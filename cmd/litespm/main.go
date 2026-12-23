package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"

	// Imported for its init side effect: it stops bubbletea's init from
	// spending 5 s on a terminal background-colour query (see its doc.go).
	_ "github.com/a-litespm/termguard"
	"github.com/sarv-projects/litespm/internal/agent"
	"github.com/sarv-projects/litespm/internal/bridge"
	"github.com/sarv-projects/litespm/internal/bundle"
	"github.com/sarv-projects/litespm/internal/catalog"
	"github.com/sarv-projects/litespm/internal/catalogbuild"
	"github.com/sarv-projects/litespm/internal/config"
	"github.com/sarv-projects/litespm/internal/discover"
	"github.com/sarv-projects/litespm/internal/doctor"
	"github.com/sarv-projects/litespm/internal/domain"
	"github.com/sarv-projects/litespm/internal/egress"
	"github.com/sarv-projects/litespm/internal/fslock"
	"github.com/sarv-projects/litespm/internal/host"
	"github.com/sarv-projects/litespm/internal/install"
	"github.com/sarv-projects/litespm/internal/invocation"
	"github.com/sarv-projects/litespm/internal/ipc"
	"github.com/sarv-projects/litespm/internal/lifecycle"
	"github.com/sarv-projects/litespm/internal/policy"
	"github.com/sarv-projects/litespm/internal/provider"
	"github.com/sarv-projects/litespm/internal/receipts"
	"github.com/sarv-projects/litespm/internal/resolver"
	"github.com/sarv-projects/litespm/internal/secrets"
	"github.com/sarv-projects/litespm/internal/skills"
	"github.com/sarv-projects/litespm/internal/state"
	"github.com/sarv-projects/litespm/internal/trust"
	"github.com/sarv-projects/litespm/internal/update"
)

// Version is the canonical LiteSPM version. Release builds override it via
// -ldflags "-X main.Version=<v>" (see scripts/build-release.sh). Keep this
// value in sync with npm/package.json — the npm postinstall downloads the
// release asset named after the npm package version.
//
// The default is "dev": a binary built from the source tree is not a release,
// so it must not print a release number.
var Version = "dev"

const (
	ProtocolVersion = "2026-07-28"
)

// skillsUsageLine is the single usage line for the skills dispatcher: the bare
// command, an unknown subcommand, and --help/-h all print exactly this text.
const skillsUsageLine = "Usage: litespm skills [add <source> | list | use <source> | find [<query>] | update [<name>...] | remove [<name>|<source>] | adopt <name> | --help]"

func main() {
	// Every interactive run: check for a newer signed binary and install it
	// before doing anything else, with a short cooldown window so a burst of
	// commands is one check. The check is silent when there is nothing to do
	// and fails open, so it can never block the command the person asked for.
	// It opens no state database, catalog, ledger or agent configuration.
	maybeAutoUpdate(os.Args[1:])

	// Every run: keep the catalog fresh. A check at most every few hours runs
	// in a detached background sync, so it never delays this command; only a
	// first run that needs the catalog downloads it in the foreground.
	maybeAutoSyncCatalog(os.Args[1:])

	if len(os.Args) < 2 {
		// The bare invocation opens the same setup surface as `litespm setup`,
		// so both get the same argument handling and the same refusal when
		// there is no terminal to answer the wizard (instead of dying with a
		// raw EOF from the first prompt).
		runSetup(nil)
		return
	}

	command := os.Args[1]

	switch command {
	case "version", "--version", "-v":
		// An unstamped build is "dev", and "vdev" is not a version.
		label := Version
		if label != "dev" {
			label = "v" + label
		}
		fmt.Printf("LiteSPM %s (Protocol %s, %s/%s, %s)\n", label, ProtocolVersion, runtime.GOOS, runtime.GOARCH, runtime.Version())

	case "setup":
		runSetup(os.Args[2:])

	case "sync":
		if code := runSync(os.Args[2:]); code != 0 {
			os.Exit(code)
		}

	case "init":
		if code := runSkillsInit(os.Args[2:]); code != 0 {
			os.Exit(code)
		}

	case "self-update", "update":
		runSelfUpdate(os.Args[2:])

	case "doctor":
		if hasFlag(os.Args[2:], "--help") || hasFlag(os.Args[2:], "-h") {
			runHelp([]string{"doctor"})
			return
		}
		if code := runDoctor(os.Args[2:]); code != 0 {
			os.Exit(code)
		}
	case "audit":
		if hasFlag(os.Args[2:], "--help") || hasFlag(os.Args[2:], "-h") {
			runHelp([]string{"audit"})
			return
		}
		if code := runAudit(os.Args[2:]); code != 0 {
			os.Exit(code)
		}

	case "marketplace", "market":
		runMarketplace(os.Args[2:])

	case "search":
		if hasFlag(os.Args[2:], "--help") || hasFlag(os.Args[2:], "-h") {
			runHelp([]string{"search"})
			return
		}
		opts, queryErr := searchQueryArgs(os.Args[2:])
		if queryErr != nil {
			fmt.Fprintf(os.Stderr, "Usage error: %v\n%s\n", queryErr, searchSynopsis)
			os.Exit(2)
		}
		runSearch(opts)

	case "auth":
		if hasFlag(os.Args[2:], "--help") || hasFlag(os.Args[2:], "-h") {
			runHelp([]string{"auth"})
			return
		}
		if code := runAuth(os.Args[2:]); code != 0 {
			os.Exit(code)
		}

	case "adopt":
		if code := runAdopt(os.Args[2:]); code != 0 {
			os.Exit(code)
		}

	case "install", "add", "i":
		runInstall(os.Args[2:])

	case "approve":
		runApprove(os.Args[2:])

	case "grant":
		runGrant(os.Args[2:])

	case "lock":
		runLock(context.Background(), os.Args[2:])

	case "copy":
		if code := runCopy(os.Args[2:]); code != 0 {
			os.Exit(code)
		}

	case "import":
		if code := runImport(os.Args[2:]); code != 0 {
			os.Exit(code)
		}

	case "catalog":
		if len(os.Args) == 3 && (os.Args[2] == "--help" || os.Args[2] == "-h") {
			runHelp([]string{"catalog"})
			return
		}
		if len(os.Args) >= 3 {
			switch os.Args[2] {
			case "sync":
				if hasFlag(os.Args[3:], "--help") || hasFlag(os.Args[3:], "-h") {
					runHelp([]string{"catalog"})
					return
				}
				if hasFlag(os.Args[3:], "--auto") {
					os.Exit(runAutoSync())
				}
				runCatalogSync()
			case "build":
				runCatalogBuild(os.Args[3:])
			default:
				fmt.Println("Usage: litespm catalog [sync|build]")
				os.Exit(2)
			}
		} else {
			fmt.Println("Usage: litespm catalog [sync|build]")
			os.Exit(2)
		}

	case "daemon":
		if hasFlag(os.Args[2:], "--help") || hasFlag(os.Args[2:], "-h") {
			fmt.Println("Usage: litespm daemon serve")
			return
		}
		if len(os.Args) != 3 || os.Args[2] != "serve" {
			fmt.Fprintln(os.Stderr, "Usage: litespm daemon serve")
			os.Exit(2)
		}
		runDaemonServe()

	case "bridge":
		runBridge(os.Args[2:])

	case "host":
		if hasFlag(os.Args[2:], "--help") || hasFlag(os.Args[2:], "-h") {
			runHelp([]string{"host"})
			return
		}
		if len(os.Args) < 3 {
			fmt.Println("Usage: litespm host [list|detect|setup <host-id>|remove <host-id>|remove --all]")
			os.Exit(2)
		}
		runHostCommand(os.Args[2:])

	case "uninstall":
		if hasFlag(os.Args[2:], "--help") || hasFlag(os.Args[2:], "-h") {
			runHelp([]string{"uninstall"})
			return
		}
		if code := runUninstall(context.Background(), os.Args[2:]); code != 0 {
			os.Exit(code)
		}
	case "remove", "rm":
		runSmartRemove(context.Background(), os.Args[2:])
	case "restore":
		runRestore(context.Background(), os.Args[2:])

	case "agent":
		runAgentCommand(os.Args[2:])

	case "capabilities", "caps":
		runCapabilities(os.Args[2:])

	case "invoke":
		if hasFlag(os.Args[2:], "--help") || hasFlag(os.Args[2:], "-h") {
			runHelp([]string{"invoke"})
			return
		}
		runInvoke(os.Args[2:])

	case "skills":
		if len(os.Args) == 3 && (os.Args[2] == "--help" || os.Args[2] == "-h") {
			fmt.Println(skillsUsageLine)
			return
		}
		if len(os.Args) < 3 {
			fmt.Println(skillsUsageLine)
			os.Exit(2)
		}
		switch os.Args[2] {
		case "add":
			runSkillsAdd(os.Args[3:])
		// `ls` and `rm` are aliases the reference installer ships and that
		// muscle memory reaches for. They must dispatch to the same functions
		// rather than to wrappers, so no behaviour can drift between the two
		// spellings.
		case "list", "ls":
			runSkillsList(os.Args[3:])
		case "update":
			runSkillsUpdate(os.Args[3:])
		case "remove", "rm":
			runSkillsRemove(os.Args[3:])
		case "use":
			if code := runSkillsUse(os.Args[3:]); code != 0 {
				os.Exit(code)
			}
		case "find":
			if code := runSkillsFind(os.Args[3:]); code != 0 {
				os.Exit(code)
			}
		case "adopt":
			if code := runSkillsAdopt(os.Args[3:]); code != 0 {
				os.Exit(code)
			}
		// --help/-h is advertised by the usage line itself; answering it with
		// "Unknown skills subcommand" and exit 2 was a dead end.
		case "--help", "-h":
			fmt.Println(skillsUsageLine)
			os.Exit(0)
		default:
			fmt.Printf("Unknown skills subcommand: %s\n", os.Args[2])
			fmt.Println(skillsUsageLine)
			os.Exit(2)
		}

	case "list":
		if code := runList(os.Args[2:], false); code != 0 {
			os.Exit(code)
		}

	case "inventory":
		if code := runList(os.Args[2:], true); code != 0 {
			os.Exit(code)
		}

	case "help", "--help", "-h":
		runHelp(os.Args[2:])

	default:
		// An unknown command is a usage error (ARCH/20): say what was wrong,
		// offer the nearest command, and point at help instead of printing the
		// whole page. The exit code says the invocation itself was wrong
		// rather than that some operation failed.
		fmt.Fprint(os.Stderr, unknownCommandMessage(command))
		os.Exit(2)
	}
}

// printUsage is a thin alias of the default help page, so a bare invocation
// and `litespm help` can never disagree (ARCH/38 §3.2).
func printUsage() {
	renderDefaultHelp(os.Stdout)
}

// unknownCommandMessage is the stderr text for an unrecognised top-level
// command: a one-line refusal, a "Did you mean" when a known command is within
// edit distance 2, and the pointer to help.
func unknownCommandMessage(command string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Unknown command %q.", command)
	if guess := nearestCommand(command); guess != "" {
		fmt.Fprintf(&b, " Did you mean %q?", guess)
	}
	b.WriteString("\nRun `litespm help` to see every command.\n")
	return b.String()
}

// nearestCommand returns the known command closest to s by Levenshtein
// distance, or "" when none is within 2. Ties break alphabetically so the
// suggestion is deterministic.
func nearestCommand(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	if s == "" || strings.HasPrefix(s, "-") {
		return ""
	}
	names := make([]string, 0, len(helpCatalog))
	for name := range helpCatalog {
		names = append(names, name)
	}
	sort.Strings(names)
	best, bestDist := "", 3
	for _, name := range names {
		if strings.HasPrefix(name, "-") {
			continue
		}
		if d := levenshtein(s, name); d < bestDist {
			best, bestDist = name, d
		}
	}
	return best
}

// levenshtein is the classic edit distance over runes.
func levenshtein(a, b string) int {
	ra, rb := []rune(a), []rune(b)
	prev := make([]int, len(rb)+1)
	cur := make([]int, len(rb)+1)
	for j := range prev {
		prev[j] = j
	}
	for i := 1; i <= len(ra); i++ {
		cur[0] = i
		for j := 1; j <= len(rb); j++ {
			cost := 1
			if ra[i-1] == rb[j-1] {
				cost = 0
			}
			cur[j] = min(prev[j]+1, cur[j-1]+1, prev[j-1]+cost)
		}
		prev, cur = cur, prev
	}
	return prev[len(rb)]
}

// defaultUpdateDownloadLimit bounds the binary download when the configuration
// does not supply a smaller limit. It mirrors the 64 MiB order of magnitude the
// updater uses for its own manifest reads and is intentionally generous enough
// for any supported platform binary.
const defaultUpdateDownloadLimit = 64 << 20

const selfUpdateDownloadTimeout = 2 * time.Minute

func selfUpdateUsage() {
	fmt.Println(`Usage: litespm self-update [--force]

Check the published release manifest for a newer binary. When one is available
it is downloaded from the release asset URL (never the release HTML page), its
SHA-256 checksum is verified, and the running executable is replaced atomically.

Flags:
  --force     reinstall or downgrade even when the manifest version is not newer
  --help, -h  show this help text`)
}

// registryURLOf returns the configured catalog origin, falling back to the
// compiled default when configuration could not be loaded.
func registryURLOf(cfg *config.Config) string {
	if cfg != nil && cfg.Catalog.RegistryURL != "" {
		return cfg.Catalog.RegistryURL
	}
	return config.DefaultRegistryURL
}

// catalogTimeoutOf returns the configured catalog request timeout
// (LITESPM_NETWORK_TIMEOUT_SEC / [network]). A zero value selects the
// catalog client's compiled default, so a configuration read failure can only
// ever fall back to the documented 30s, never disable the bound.
func catalogTimeoutOf(cfg *config.Config) time.Duration {
	if cfg == nil || cfg.Network.Timeout <= 0 {
		return 0
	}
	return cfg.Network.Timeout
}

// catalogSyncTimeout bounds one full catalog sync. The release tree is about
// 100 MB across several files, so a ten-second ceiling failed on ordinary
// links; five minutes covers a slow download.
//
// A configured network timeout wins only when the operator raised it above the
// compiled default. config.DefaultConfig always fills Network.Timeout with 30s,
// so a loaded config can never be told apart from "unset" by comparing against
// zero: the previous `> 0` test made the five-minute budget unreachable and a
// 100 MB sync was cut off at 30 seconds on every ordinary connection.
func catalogSyncTimeout(cfg *config.Config) time.Duration {
	const syncBudget = 5 * time.Minute
	if cfg != nil && cfg.Network.Timeout > config.DefaultConfig(nil).Network.Timeout {
		return cfg.Network.Timeout
	}
	return syncBudget
}

// policyDefaultsFrom maps loaded configuration onto the policy engine's
// defaults. When configuration could not be read at all it returns the secure
// compiled defaults rather than a zero value, because a config read failure
// must never weaken the policy gate (a zero value would switch
// EnforceSignatures off).
func policyDefaultsFrom(cfg *config.Config) policy.Defaults {
	if cfg == nil {
		return policy.SecureDefaults()
	}
	return policy.Defaults{
		DefaultLevel:      cfg.Policy.DefaultLevel,
		EnforceSignatures: cfg.Policy.EnforceSignatures,
	}
}

func runSelfUpdate(args []string) {
	if hasFlag(args, "--help") || hasFlag(args, "-h") {
		selfUpdateUsage()
		return
	}
	force := hasFlag(args, "--force")

	ctx := context.Background()
	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: failed to resolve platform paths: %v\n", err)
		os.Exit(1)
	}

	// The release manifest is the GitHub Releases API document published by the
	// release workflow. The catalog registry origin is a different service
	// (catalog metadata) and is never consulted for binaries. Configuration may
	// still bound the download size.
	maxDownload := int64(defaultUpdateDownloadLimit)
	if cfg, cfgErr := config.LoadCurrentConfig(); cfgErr == nil && cfg != nil && cfg.Network.MaxDownloadSizeBytes > 0 {
		maxDownload = cfg.Network.MaxDownloadSizeBytes
	}

	u := update.NewUpdater(update.DefaultReleaseManifestURL)
	curVer := Version
	if curVer != "dev" && !strings.HasPrefix(curVer, "v") {
		curVer = "v" + curVer
	}
	fmt.Printf("Checking for LiteSPM updates (current: %s)...\n", curVer)
	status, info, err := u.CheckForUpdateWithOptions(ctx, Version, force)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Update check failed: %v\n", err)
		os.Exit(1)
	}

	if !status.UpdateAvailable {
		fmt.Printf("LiteSPM is already up to date (%s is latest).\n", curVer)
		return
	}

	// ReleaseURL is the human-facing release page; the binary and its checksum
	// live on the per-asset download URLs. Fail closed when either is missing
	// rather than downloading HTML bytes as if they were a binary.
	binName := update.TargetBinaryName()
	downloadURL, expectedChecksum, err := releaseDownloadTarget(info, binName)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Update aborted: %v\n", err)
		os.Exit(1)
	}

	fmt.Printf("New version available: v%s (current: %s)\n", status.LatestVersion, curVer)
	fmt.Printf("Release URL: %s\n", info.ReleaseURL)
	execPath, err := os.Executable()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to locate the running executable: %v\n", err)
		os.Exit(1)
	}
	fmt.Printf("Target binary: %s\n", execPath)

	stagingDir := paths.StagingPath()
	fmt.Printf("Downloading %s...\n", downloadURL)
	downloadCtx, cancelDownload := context.WithTimeout(ctx, selfUpdateDownloadTimeout)
	payload, err := downloadUpdatePayload(downloadCtx, nil, downloadURL, maxDownload)
	cancelDownload()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to download update: %v\n", err)
		os.Exit(1)
	}

	// Signature verification (R3/B2): the checksum proves the download is
	// intact, and it ships in the same release as the binary — so it cannot
	// answer "who produced this". The Sigstore bundle can: release.yml signs
	// every asset with its OIDC identity (keyless), and the certificate SAN
	// pins the signer to this repository's release workflow on a v-tag ref.
	// A bundle that exists but does not verify always aborts — including when the
	// verifier cannot run at all. A release that publishes no bundle (pre-signing)
	// is refused by default. LITESPM_ALLOW_UNSIGNED_RELEASE=1 is the explicit
	// opt-out for a pre-signing release and prints a warning.
	if err := verifyDownloadedUpdate(ctx, u, info, binName, payload, stagingDir); err != nil {
		fmt.Fprintf(os.Stderr, "Update aborted: %v\n", err)
		os.Exit(1)
	}

	fmt.Println("Verifying SHA-256 checksum and applying atomic update...")
	if err := u.ApplyUpdate(ctx, payload, expectedChecksum, execPath, stagingDir); err != nil {
		fmt.Fprintf(os.Stderr, "Self-update failed: %v\n", err)
		os.Exit(1)
	}
	fmt.Printf("LiteSPM updated to v%s.\n", status.LatestVersion)
}

func downloadUpdatePayload(ctx context.Context, client *http.Client, rawURL string, limit int64) ([]byte, error) {
	if client == nil {
		client = egress.NewClient(egress.Policy{Timeout: selfUpdateDownloadTimeout})
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, fmt.Errorf("create update request: %w", err)
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("download returned HTTP %d", resp.StatusCode)
	}
	payload, err := readBounded(resp.Body, limit)
	if err != nil {
		return nil, fmt.Errorf("read update payload: %w", err)
	}
	return payload, nil
}

// releaseDownloadTarget selects the platform binary URL and its mandatory
// checksum from a release document. Both are required: an update with no
// checksum must never be applied.
func releaseDownloadTarget(info *update.ReleaseInfo, binName string) (downloadURL, checksum string, err error) {
	if info == nil {
		return "", "", fmt.Errorf("release manifest returned no release information")
	}
	downloadURL = strings.TrimSpace(info.DownloadURLs[binName])
	if downloadURL == "" {
		return "", "", fmt.Errorf("release %s publishes no binary asset for %s", info.Version, binName)
	}
	checksum = strings.TrimSpace(info.ChecksumsSHA256[binName])
	if checksum == "" {
		return "", "", fmt.Errorf("release %s publishes no SHA-256 checksum for %s", info.Version, binName)
	}
	return downloadURL, checksum, nil
}

// verifyDownloadedUpdate checks the release's Sigstore bundle for the target
// binary against the bytes just downloaded, before they can be installed.
//
// A published bundle that fails, cannot be fetched, or cannot be verified is
// always fatal. A release with no bundle is also refused by default. Only the
// explicit LITESPM_ALLOW_UNSIGNED_RELEASE=1 opt-out permits checksum-only
// verification for pre-signing releases, matching the npm installer.
func verifyDownloadedUpdate(ctx context.Context, u *update.Updater, info *update.ReleaseInfo, binName string, payload []byte, stagingDir string) error {
	if info == nil {
		return fmt.Errorf("no release information to verify against")
	}
	bundleURL := strings.TrimSpace(info.BundleURLs[binName+trust.DefaultBundleSuffix])
	if bundleURL == "" {
		if !unsignedReleaseAllowed() {
			return fmt.Errorf("release %s publishes no signature bundle for %s; signed self-updates are required by default. For a pre-signing release only, set LITESPM_ALLOW_UNSIGNED_RELEASE=1 to explicitly accept checksum-only verification", info.Version, binName)
		}
		fmt.Println("WARNING: LITESPM_ALLOW_UNSIGNED_RELEASE=1 is set; this release has no signature bundle. Verifying SHA-256 only does not authenticate the publisher.")
		return nil
	}
	bundle, err := u.FetchAsset(ctx, bundleURL)
	if err != nil {
		return fmt.Errorf("release %s publishes a signature bundle for %s but it could not be fetched: %w", info.Version, binName, err)
	}
	if err := os.MkdirAll(stagingDir, 0o700); err != nil {
		return fmt.Errorf("prepare staging for signature verification: %w", err)
	}
	payloadPath := filepath.Join(stagingDir, binName+".download")
	bundlePath := filepath.Join(stagingDir, binName+trust.DefaultBundleSuffix)
	if err := os.WriteFile(payloadPath, payload, 0600); err != nil {
		return fmt.Errorf("stage downloaded binary for verification: %w", err)
	}
	defer func() { _ = os.Remove(payloadPath) }()
	if err := os.WriteFile(bundlePath, bundle, 0600); err != nil {
		return fmt.Errorf("stage signature bundle for verification: %w", err)
	}
	defer func() { _ = os.Remove(bundlePath) }()

	verdict := (trust.BlobVerifier{}).VerifyBundle(ctx, payloadPath, bundlePath)
	switch verdict.Result {
	case trust.ResultVerified:
		fmt.Println("Signature verified (keyless: this repository's release workflow on a v-tag).")
		return nil
	case trust.ResultFailed:
		return fmt.Errorf("signature verification FAILED for %s: %s — the downloaded bytes do not match the release's signing identity; refusing to install them", binName, verdict.Detail)
	default:
		return fmt.Errorf("release %s publishes a signature bundle for %s but it cannot be verified here (%s); refusing to install unverified bytes — ensure the Sigstore trust root can be fetched to verify this release", info.Version, binName, verdict.Detail)
	}
}

// unsignedReleaseAllowed is an explicit, opt-in downgrade for releases cut
// before artifact signing was introduced. Unknown values never weaken the
// signature-required default.
func unsignedReleaseAllowed() bool {
	switch strings.TrimSpace(strings.ToLower(os.Getenv("LITESPM_ALLOW_UNSIGNED_RELEASE"))) {
	case "1", "true", "yes":
		return true
	default:
		return false
	}
}

// readBounded reads at most limit bytes and refuses an oversized payload rather
// than truncating it into a corrupt binary.
func readBounded(r io.Reader, limit int64) ([]byte, error) {
	if limit <= 0 {
		return nil, fmt.Errorf("invalid download limit %d", limit)
	}
	data, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("download exceeds the %d byte limit", limit)
	}
	return data, nil
}

func runInteractiveWizard() {
	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: failed to resolve platform paths: %v\n", err)
		os.Exit(1)
	}

	w := NewWizard(interactiveStdin(), os.Stdout, paths)
	if err := w.Run(context.Background()); err != nil {
		fmt.Fprintf(os.Stderr, "Setup error: %v\n", err)
		os.Exit(1)
	}
}

// setupUsage prints the setup help page. It renders the same page `litespm help
// setup` renders, so the two can never disagree about the accepted forms.
func setupUsage(w io.Writer) {
	if page, ok := helpCatalog["setup"]; ok {
		renderHelp(w, page)
		return
	}
	fmt.Fprintln(w, "Usage: litespm setup [--agent <host-id> | --all] [--help]")
}

// setupUsageError reports a bad `litespm setup` invocation: the reason on
// stderr, then the accepted forms, exit 2 (the ARCH/20 usage convention the
// other commands follow).
func setupUsageError(format string, a ...any) {
	fmt.Fprintf(os.Stderr, "Setup error: "+format+"\n\n", a...)
	setupUsage(os.Stderr)
	os.Exit(2)
}

// runSetup implements `litespm setup [--agent <host-id>]` and the bare
// `litespm` invocation, which opens the same wizard.
//
// Arguments are no longer discarded: `--help` prints the page and exits 0, and
// anything else that is not `--agent <host-id>` is a usage error naming the
// accepted forms. Without a terminal and without `--agent`, the interactive
// path is refused with a plain message that names the non-interactive
// alternatives, instead of starting the wizard and dying on the first prompt
// with a raw "Setup error: EOF".
//
// The interactive wizard and the `--agent` form write through the same adapter
// PlanSetup/ApplySetup pair as `litespm host setup <host-id>` (see
// applyHostSetup), so the spellings cannot drift apart.
func runSetup(args []string) {
	agentID := ""
	allDetected := false
	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "--help", "-h":
			setupUsage(os.Stdout)
			return
		case "--all", "-a":
			allDetected = true
		case "--yes", "-y":
			// Accept and skip here; used by applyHostSetup below via hasFlag.
		case "--agent":
			if i+1 >= len(args) {
				setupUsageError("--agent requires a host id")
			}
			if agentID != "" {
				setupUsageError("--agent given more than once")
			}
			agentID = strings.TrimSpace(args[i+1])
			if agentID == "" || strings.HasPrefix(agentID, "-") {
				setupUsageError("--agent requires a host id")
			}
			i++
		default:
			setupUsageError("unexpected argument %q", args[i])
		}
	}

	autoYes := hasFlag(args, "--yes") || hasFlag(args, "-y")
	if allDetected {
		if agentID != "" {
			setupUsageError("cannot combine --all with --agent")
		}
		if code := applyAllDetectedSetup(context.Background(), autoYes); code != 0 {
			os.Exit(code)
		}
		return
	}

	if agentID != "" {
		if code := applyHostSetup(context.Background(), agentID, autoYes); code != 0 {
			os.Exit(code)
		}
		return
	}

	if !stdinIsTerminal() {
		fmt.Fprintln(os.Stderr, "litespm setup needs an interactive terminal to ask which agent to configure.")
		fmt.Fprintln(os.Stderr, "Name the agent instead — the command then runs without prompts:")
		fmt.Fprintln(os.Stderr, "    litespm setup --agent <host-id>")
		fmt.Fprintln(os.Stderr, "    litespm host setup <host-id>")
		fmt.Fprintln(os.Stderr, "Run `litespm host list` to see the host ids.")
		os.Exit(1)
	}
	// The wizard's questions are written to stdout. With stdout redirected to a
	// file or pipe they would be invisible while the process waited on the
	// keyboard — a hang with no explanation. Say so instead of starting.
	if !isTerminal(os.Stdout) {
		fmt.Fprintln(os.Stderr, "litespm setup draws its questions on the terminal, but its output is redirected,")
		fmt.Fprintln(os.Stderr, "so you would not see them. Run `litespm` without redirecting its output, or")
		fmt.Fprintln(os.Stderr, "name the agent instead — the command then runs without prompts:")
		fmt.Fprintln(os.Stderr, "    litespm setup --agent <host-id>")
		fmt.Fprintln(os.Stderr, "Run `litespm host list` to see the host ids.")
		os.Exit(1)
	}

	runInteractiveWizard()
}

// resolveRequestedBinaryPath resolves the binary path a host.setup-style call
// asked for. An empty request means "this binary". A non-empty one must name the
// same file as the running executable: these handlers write the command an
// agent host will execute and carry no plan or approval binding of their own, so
// a caller — including a shell an agent itself runs — must not be able to point
// the host at a program of its choosing. os.SameFile compares the underlying
// file, so a symlink or another spelling of the same binary still passes.
func resolveRequestedBinaryPath(requested, self string) (string, error) {
	requested = strings.TrimSpace(requested)
	if requested == "" {
		return self, nil
	}
	requestedInfo, err := os.Stat(requested)
	if err != nil {
		return "", fmt.Errorf("binaryPath %q does not name an existing file: %w", requested, err)
	}
	selfInfo, err := os.Stat(self)
	if err != nil {
		return "", fmt.Errorf("stat the running executable %q: %w", self, err)
	}
	if !os.SameFile(requestedInfo, selfInfo) {
		return "", fmt.Errorf("binaryPath %q is not the running litespm binary (%s); refusing to write a foreign command into an agent host config", requested, self)
	}
	return self, nil
}

// applyHostSetup plans and applies the LiteSPM bridge entry for one host and
// prints where it wrote and what it backed up. The adapters keep their
// backup-before-write, empty-content and compare-and-swap guards; this is the
// single write path behind `litespm host setup <host-id>` and
// `litespm setup --agent <host-id>`, so the two forms cannot drift apart. It
// returns the exit code rather than exiting, so callers keep the ARCH/20
// convention (0 success, 1 failed) without a second implementation.
// previewHostPlan shows exactly what a setup will write before it writes it.
// The difference between "preview the change" and "write the change" must be
// visible for every path that touches a user's agent config.
func previewHostPlan(plan *host.HostChangePlan) {
	fmt.Fprintf(os.Stdout, "Config file: %s\n", plan.ConfigPath)
	lines, hidden := changePreview(plan.OriginalContent, plan.ProposedContent, 24)
	if len(lines) > 0 {
		fmt.Fprintln(os.Stdout, renderDiffPreview(lines, hidden))
	}
	if plan.BackupPath != "" {
		fmt.Fprintf(os.Stdout, "Backup: %s\n", plan.BackupPath)
	}
}

// confirmHostWrite gates a host-config write on an explicit human confirmation.
// A terminal asks with the safe default of "no". A non-interactive caller must
// pass --yes after reviewing the printed plan; refusing there is deliberate —
// this tool edits other programs' config files.
func confirmHostWrite(plan *host.HostChangePlan, yes bool) bool {
	previewHostPlan(plan)
	if yes {
		return true
	}
	if !terminalUIAvailable(interactiveStdin(), os.Stdout) {
		fmt.Fprintln(os.Stderr, "Refusing to change an agent config without confirmation in a non-interactive session. Review the plan above and re-run with --yes.")
		return false
	}
	return askApply(os.Stdout, "Write this change?")
}

func applyHostSetup(ctx context.Context, hostID string, yes bool) int {
	adapter, err := host.GetAdapter(hostID)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error: %v\n", err)
		return 1
	}

	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error resolving paths: %v\n", err)
		return 1
	}
	execPath, _ := os.Executable()
	plan, err := adapter.PlanSetup(ctx, execPath, paths.BackupsPath())
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to plan setup: %v\n", err)
		return 1
	}
	if !confirmHostWrite(plan, yes) {
		fmt.Println("Nothing was written: the change was not confirmed.")
		return 1
	}

	result, err := adapter.ApplySetup(ctx, plan)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to apply setup: %v\n", err)
		return 1
	}

	if terminalUIAvailable(interactiveStdin(), os.Stdout) {
		home := userHome()
		lines := []string{uiKV("wrote", shortHome(result.ConfigPath, home))}
		if result.BackupPath != "" {
			lines = append(lines, uiKV("backup", shortHome(result.BackupPath, home)))
		}
		footer := "Restart the agent to load LiteSPM."
		if info, ok := host.MarketplaceCommandFor(hostID); ok {
			footer = fmt.Sprintf("Start %s and type %s to browse capabilities.", adapter.Descriptor().DisplayName, info.Invoke)
		}
		fmt.Println(uiCard(os.Stdout, "ok", "✓ Connected "+adapter.Descriptor().DisplayName, lines, footer))
		// The marketplace command is still written, and reported under the card.
		installMarketplaceCommand(ctx, os.Stdout, hostID, execPath)
		return 0
	}
	fmt.Printf("✓ Successfully configured %s:\n", adapter.Descriptor().DisplayName)
	fmt.Printf("  • Config File: %s\n", result.ConfigPath)
	if result.BackupPath != "" {
		fmt.Printf("  • Backup:      %s\n", result.BackupPath)
	}
	installMarketplaceCommand(ctx, os.Stdout, hostID, execPath)
	return 0
}

// applyAllDetectedSetup scans this machine for all detected agent configuration
// files and registers the LiteSPM bridge with each of them in one operation.
func applyAllDetectedSetup(ctx context.Context, yes bool) int {
	adapters := host.ListAdapters()
	configured := 0
	failed := 0
	alreadySetUp := 0
	declined := 0

	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error resolving paths: %v\n", err)
		return 1
	}
	execPath, err := os.Executable()
	if err != nil {
		execPath = "litespm"
	}

	fmt.Println("Scanning for installed AI agents on this machine...")
	for _, adapter := range adapters {
		desc := adapter.Descriptor()
		cfgPath, detErr := adapter.DetectConfig(ctx, domain.ScopeUser)
		if detErr != nil || cfgPath == "" {
			continue
		}
		if _, statErr := os.Stat(cfgPath); statErr != nil {
			continue
		}

		verification, vErr := adapter.VerifySetup(ctx)
		if vErr == nil && verification != nil && verification.Registered {
			alreadySetUp++
			fmt.Printf("○ %s is already configured (%s)\n", desc.DisplayName, cfgPath)
			continue
		}

		plan, pErr := adapter.PlanSetup(ctx, execPath, paths.BackupsPath())
		if pErr != nil {
			failed++
			fmt.Printf("✗ Failed to plan %s: %v\n", desc.DisplayName, pErr)
			continue
		}

		fmt.Printf("\n%s:\n", desc.DisplayName)
		if !confirmHostWrite(plan, yes) {
			fmt.Println("  Skipped — the change was not confirmed.")
			declined++
			continue
		}
		result, aErr := adapter.ApplySetup(ctx, plan)
		if aErr != nil {
			failed++
			fmt.Printf("✗ Failed to apply %s: %v\n", desc.DisplayName, aErr)
			continue
		}

		configured++
		fmt.Printf("✓ Configured %s (%s)\n", desc.DisplayName, result.ConfigPath)
		installMarketplaceCommand(ctx, os.Stdout, desc.HostID, execPath)
	}

	fmt.Printf("\nBatch setup summary: %d configured · %d already set up · %d declined · %d failed\n",
		configured, alreadySetUp, declined, failed)
	if failed > 0 {
		return 1
	}
	return 0
}

const bridgeUsage = "Usage: litespm bridge stdio [--host <host-id>] [--workspace <dir>]\n\n" +
	"  --host      the agent host id this bridge serves (default: generic).\n" +
	"  --workspace the project directory to report as this agent's project, when it\n" +
	"              is not the process working directory. It only WIDENS what\n" +
	"              list_installed, load_skill and read_skill_resource can see: the\n" +
	"              agent's user-scope installs are always visible, and naming a\n" +
	"              project adds that project's installs (each labelled with its\n" +
	"              scope). It is a selection key, not an authorization boundary.\n"

func runBridge(args []string) {
	hostID := "generic"
	workspace := ""
	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "--help", "-h":
			fmt.Print(bridgeUsage)
			return
		case "--host":
			if i+1 < len(args) {
				hostID = args[i+1]
				i++
			}
		case "--workspace", "-w":
			if i+1 < len(args) {
				workspace = args[i+1]
				i++
			}
		}
	}

	paths, err := config.ResolvePlatformPaths()
	var client *ipc.Client
	var pending chan *ipc.Client
	if err != nil {
		// Standalone mode has no capability data; say so instead of letting a
		// silent path failure masquerade as a working bridge.
		fmt.Fprintf(os.Stderr, "litespm bridge: platform path resolution failed: %v; running standalone with no capabilities\n", err)
	} else if c, dialErr := ipc.Dial(paths.IPCEndpoint()); dialErr == nil {
		client = c
		defer client.Close()
	} else {
		// Cold machine: start (or wait for) the daemon in the background and
		// answer the MCP handshake now. Agents time the handshake out (OpenCode
		// gives up after 60s), and a cold daemon loads the whole catalog first.
		pending = make(chan *ipc.Client, 1)
		go func() {
			c, dialErr := connectOrStartDaemon(context.Background(), paths)
			if dialErr != nil {
				fmt.Fprintf(os.Stderr, "litespm bridge: daemon dial failed: %v; running standalone with no capabilities (start it with 'litespm daemon serve')\n", dialErr)
				if tail := daemonLogTail(paths, 500); tail != "" {
					fmt.Fprintf(os.Stderr, "litespm bridge: daemon log tail:\n%s\n", tail)
				}
				pending <- nil
				return
			}
			pending <- c
		}()
	}

	shim := bridge.NewShim(hostID, client, os.Stdin, os.Stdout)
	if pending != nil {
		shim.SetPendingClient(pending)
	}
	// Best effort, never fatal: a bridge that cannot name the project still
	// serves the user scope, which is what every bridge did before.
	shim.ProjectRoot = resolveBridgeProjectRoot(workspace)
	if err := shim.Serve(context.Background()); err != nil && err != io.EOF {
		fmt.Fprintf(os.Stderr, "Bridge error: %v\n", err)
		os.Exit(1)
	}
}

// resolveBridgeProjectRoot resolves the project directory this bridge reports:
// --workspace when given, else the process working directory. Any failure —
// no working directory, a path that is not a directory — yields "" (no project
// context) rather than an error, because losing the project scope must never
// stop the bridge from serving the user scope.
func resolveBridgeProjectRoot(workspace string) string {
	dir := workspace
	if dir == "" {
		cwd, err := os.Getwd()
		if err != nil {
			return ""
		}
		dir = cwd
	}
	abs, err := resolveProjectDir(dir)
	if err != nil {
		return ""
	}
	return abs
}

func runHostCommand(args []string) {
	if len(args) == 0 || hasFlag(args, "--help") || hasFlag(args, "-h") {
		runHelp([]string{"host"})
		return
	}
	ctx := context.Background()
	sub := args[0]

	switch sub {
	case "list":
		if hasFlag(args[1:], "--help") || hasFlag(args[1:], "-h") {
			runHelp([]string{"host"})
			return
		}
		renderHostList(ctx, os.Stdout)

	case "detect":
		if hasFlag(args[1:], "--help") || hasFlag(args[1:], "-h") {
			runHelp([]string{"host"})
			return
		}
		showAll := hasFlag(args[1:], "--all") || hasFlag(args[1:], "-a")
		jsonOut := hasFlag(args[1:], "--json")
		cwd, _ := os.Getwd()
		if jsonOut {
			detected, err := host.DescribeDetection(ctx, cwd)
			if err != nil {
				fmt.Fprintf(os.Stderr, "Detection error: %v\n", err)
				os.Exit(1)
			}
			out := detected
			if !showAll {
				out = make([]host.DetectRow, 0, len(detected))
				for _, v := range detected {
					if v.Configured || v.BinaryPath != "" || v.Registered {
						out = append(out, v)
					}
				}
			}
			enc := json.NewEncoder(os.Stdout)
			enc.SetIndent("", "  ")
			if err := enc.Encode(map[string]any{
				"totalSupported": len(detected),
				"detectedCount":  len(out),
				"hosts":          out,
			}); err != nil {
				fmt.Fprintf(os.Stderr, "JSON encode error: %v\n", err)
				os.Exit(1)
			}
			return
		}
		if code := renderHostDetect(ctx, os.Stdout, cwd, showAll); code != 0 {
			os.Exit(code)
		}

	case "setup":
		if hasFlag(args[1:], "--help") || hasFlag(args[1:], "-h") {
			runHelp([]string{"host"})
			return
		}
		if len(args) < 2 {
			fmt.Println("Usage: litespm host setup <host-id>")
			os.Exit(2)
		}
		if code := applyHostSetup(ctx, args[1], hasFlag(args[2:], "--yes") || hasFlag(args[2:], "-y")); code != 0 {
			os.Exit(code)
		}

	case "remove":
		if hasFlag(args[1:], "--help") || hasFlag(args[1:], "-h") {
			runHelp([]string{"host"})
			return
		}
		runHostRemove(ctx, args[1:])

	default:
		fmt.Printf("Unknown host subcommand: %s\n", sub)
		os.Exit(2)
	}
}

// runHostRemove takes the bridge entry back out of one host, or out of every
// host that currently has it. Installing is only defensible if uninstalling is
// equally easy.
func runHostRemove(ctx context.Context, args []string) {
	if len(args) == 0 {
		fmt.Println("Usage: litespm host remove <host-id> | --all")
		os.Exit(2)
	}

	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error resolving paths: %v\n", err)
		os.Exit(1)
	}

	if args[0] == "--all" || args[0] == "all" {
		results := host.RemoveFromAll(ctx, paths.BackupsPath())
		removed, absent, failed := 0, 0, 0
		for _, r := range results {
			switch {
			case r.Removed:
				removed++
				fmt.Printf("✓ removed from %s (%s)\n", r.HostID, r.ConfigPath)
			case r.Reason != "":
				absent++
				if r.ConfigPath == "" {
					failed++
					fmt.Printf("! %s: %s\n", r.HostID, r.Reason)
				}
			}
		}
		fmt.Printf("\n%d removed · %d had nothing to remove · %d could not be read\n",
			removed, absent-failed, failed)
		return
	}

	adapter, err := host.GetAdapter(args[0])
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error: %v\n", err)
		os.Exit(1)
	}
	result, err := host.RemoveSetup(ctx, adapter, paths.BackupsPath())
	if err != nil {
		fmt.Fprintf(os.Stderr, "Removal failed: %v\n", err)
		os.Exit(1)
	}
	if result == nil || !result.Removed {
		reason := "nothing to do"
		if result != nil && result.Reason != "" {
			reason = result.Reason
		}
		fmt.Printf("○ %s was not modified: %s\n", adapter.Descriptor().DisplayName, reason)
		return
	}
	fmt.Printf("✓ Removed the LiteSPM bridge entry from %s\n", adapter.Descriptor().DisplayName)
	fmt.Printf("  • Config File: %s\n", result.ConfigPath)
	if result.BackupPath != "" {
		fmt.Printf("  • Backup:      %s\n", result.BackupPath)
	}
}

// runUninstall reverses everything LiteSPM wrote in its own right: the bridge
// entry in every host config it touched. Skill directories and the MCP server
// entries registered by `litespm install` are reported rather than deleted:
// skills because a directory may contain files the user added alongside ours,
// MCP entries because each one belongs to its install record and is removed
// through that record. It returns the exit code (0 success, 1 failed) instead
// of exiting, so tests can drive the real path; main maps it to os.Exit.
func runUninstall(ctx context.Context, args []string) int {
	if hasFlag(args, "--help") || hasFlag(args, "-h") {
		return helpTo(os.Stdout, os.Stderr, []string{"uninstall"})
	}
	dryRun := false
	for _, a := range args {
		switch a {
		case "--dry-run":
			dryRun = true
		case "--help", "-h":
			return helpTo(os.Stdout, os.Stderr, []string{"uninstall"})
		default:
			fmt.Fprintf(os.Stderr, "Unknown argument: %s\nRun `litespm uninstall --help` for usage.\n", a)
			return 2
		}
	}

	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error resolving paths: %v\n", err)
		return 1
	}

	fmt.Println("Removing the LiteSPM bridge entry from every agent host config…")
	fmt.Println()

	// A dry run must not touch anything, so it plans without applying.
	var removed, untouched, failed int
	if dryRun {
		for _, adapter := range host.ListAdapters() {
			plan, result, err := host.PlanRemoval(ctx, adapter, paths.BackupsPath())
			switch {
			case err != nil:
				failed++
				fmt.Printf("  ! %-16s %v\n", adapter.Descriptor().HostID, err)
			case plan != nil && result != nil && result.Removed:
				removed++
				fmt.Printf("  - %-16s would remove from %s\n", adapter.Descriptor().HostID, result.ConfigPath)
			default:
				untouched++
			}
		}
	} else {
		for _, r := range host.RemoveFromAll(ctx, paths.BackupsPath()) {
			switch {
			case r.Removed:
				removed++
				fmt.Printf("  ✓ %-16s removed from %s\n", r.HostID, r.ConfigPath)
			case r.ConfigPath == "":
				failed++
				fmt.Printf("  ! %-16s %s\n", r.HostID, r.Reason)
			default:
				untouched++
			}
		}
	}

	fmt.Println()
	if dryRun {
		fmt.Printf("Dry run: %d host config(s) would be modified, %d had nothing to remove, %d could not be read.\n",
			removed, untouched, failed)
		fmt.Println("Re-run without --dry-run to apply.")
		return 0
	}
	fmt.Printf("Done: %d host config(s) cleaned, %d had nothing to remove, %d could not be read.\n",
		removed, untouched, failed)

	fmt.Println()
	reportUninstallRemainder(ctx, paths)
	return 0
}

// uninstallRemainder is what `litespm uninstall` deliberately leaves behind,
// read from the same records the removal commands themselves read: the install
// table (MCP servers registered by `litespm install`) and the skills ledger
// (directories copied by `litespm skills add`).
type uninstallRemainder struct {
	mcpInstallIDs []string
	skillDirs     int
	problems      []string
}

// readUninstallRemainder enumerates those records best-effort. An unreadable
// store must not fail an uninstall that has already stripped the bridge, so
// each failure is collected and reported rather than raised; a missing state
// database or ledger means nothing was recorded, and neither is created just
// to answer the question.
func readUninstallRemainder(ctx context.Context, paths *config.PlatformPaths) uninstallRemainder {
	var rem uninstallRemainder

	if entries, err := loadSkillLedgerEntries(paths); err != nil {
		rem.problems = append(rem.problems, fmt.Sprintf("skills ledger: %v", err))
	} else {
		rem.skillDirs = len(entries)
	}

	dbPath := paths.StateDBPath()
	if _, err := os.Stat(dbPath); os.IsNotExist(err) {
		return rem
	} else if err != nil {
		rem.problems = append(rem.problems, fmt.Sprintf("state database: %v", err))
		return rem
	}

	db, err := state.Open(dbPath)
	if err != nil {
		rem.problems = append(rem.problems, fmt.Sprintf("state database: %v", err))
		return rem
	}
	defer func() { _ = db.Close() }()

	for _, scope := range []domain.InstallScope{domain.ScopeUser, domain.ScopeProject} {
		recs, err := db.ListInstalls(ctx, scope, "")
		if err != nil {
			rem.problems = append(rem.problems, fmt.Sprintf("install records: %v", err))
			return rem
		}
		for _, rec := range recs {
			if rec.Kind == domain.KindMCP {
				rem.mcpInstallIDs = append(rem.mcpInstallIDs, rec.InstallID)
			}
		}
	}
	return rem
}

// reportUninstallRemainder is the epilogue that names what remains, per kind,
// and the exact command that removes each. Before it, the section named only
// skill directories and backups: a user who ran `uninstall` believed LiteSPM
// was gone while every MCP server `litespm install` had registered was still
// in their agent configs — entries they never hand-wrote and may not
// recognise. The counts come from the records; an unreadable store is reported
// as unreadable, never guessed at.
func reportUninstallRemainder(ctx context.Context, paths *config.PlatformPaths) {
	fmt.Println("Still on disk:")

	rem := readUninstallRemainder(ctx, paths)
	if len(rem.problems) > 0 {
		fmt.Printf("  • What remains could not be read: %s\n", strings.Join(rem.problems, "; "))
		fmt.Println("    Run `litespm list` and `litespm skills list` to see what is tracked.")
	} else {
		if len(rem.mcpInstallIDs) > 0 {
			fmt.Printf("  • `litespm install` still records %d MCP server install%s:\n",
				len(rem.mcpInstallIDs), plural(len(rem.mcpInstallIDs)))
			for _, id := range rem.mcpInstallIDs {
				fmt.Printf("        litespm install remove %s\n", id)
			}
			fmt.Println("    Each command strips only LiteSPM's entry from the agent configs and")
			fmt.Println("    keeps nodes you edited afterwards.")
		}
		if rem.skillDirs > 0 {
			fmt.Printf("  • `litespm skills add` copied %d skill director%s into the agents' own skills trees.\n",
				rem.skillDirs, pluralY(rem.skillDirs))
			fmt.Println("    They may hold files you added yourself, so this command does not delete them.")
			fmt.Println("    See what is tracked, then remove it:")
			fmt.Println("        litespm skills list")
			fmt.Println("        litespm skills remove --all            # project-scope entries")
			fmt.Println("        litespm skills remove --all --global   # user-scope entries")
		}
		if len(rem.mcpInstallIDs) == 0 && rem.skillDirs == 0 {
			fmt.Println("  • No MCP server installs or skill directories are recorded as remaining.")
		}
	}
	fmt.Println("  • Backups written next to each config. They are your restore points;")
	fmt.Println("    delete them yourself once you are satisfied.")
}

// runInstallRemove is the terminal counterpart of the install.remove RPC:
// the same ledger-driven, symmetric removal — strip only the nodes LiteSPM
// still owns, keep every node the user edited, then delete state.
func runInstallRemove(args []string) {
	if len(args) == 1 && (args[0] == "--help" || args[0] == "-h") {
		fmt.Println(`Usage: litespm install remove <installId>

Removes one installed package: LiteSPM's own entries are stripped out of the
host configs (restoring any user entry they replaced), and nodes you edited
after the install are kept, not deleted.

See also:
  litespm restore <installId>   byte-exact rollback to the pre-install state`)
		return
	}
	if len(args) != 1 || strings.HasPrefix(args[0], "-") {
		fmt.Println(`Usage: litespm install remove <installId>

Removes one installed package: LiteSPM's own entries are stripped out of the
host configs (restoring any user entry they replaced), and nodes you edited
after the install are kept, not deleted.

See also:
  litespm restore <installId>   byte-exact rollback to the pre-install state`)
		os.Exit(2)
	}

	ctx := context.Background()
	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error resolving paths: %v\n", err)
		os.Exit(1)
	}
	db, err := state.Open(paths.StateDBPath())
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error opening state: %v\n", err)
		os.Exit(1)
	}
	defer func() { _ = db.Close() }()

	installID, err := resolveRemoveID(ctx, db, args[0])
	if err != nil {
		fmt.Fprintf(os.Stderr, "Remove failed: %v\n", err)
		os.Exit(1)
	}
	if err := removeInstalledPackage(ctx, db, paths.DataRoot, installID); err != nil {
		fmt.Fprintf(os.Stderr, "Remove failed: %v\n", err)
		os.Exit(1)
	}
	fmt.Printf("✓ Removed %s\n", installID)
	fmt.Println("  LiteSPM's entries were stripped from the host configs; nodes you edited were kept.")
}

// runSmartRemove unifies package removal and skills removal under `litespm remove <name>`.
func runSmartRemove(ctx context.Context, args []string) {
	if hasFlag(args, "--help") || hasFlag(args, "-h") {
		fmt.Println("Usage: litespm remove <package-id|skill-name|install-id> [flags]")
		fmt.Println("\nRemoves an installed MCP server, plugin, or skill from your agent hosts.")
		fmt.Println("\nFlags:")
		fmt.Println("  --scope user|project  limit removal to global or project scope")
		fmt.Println("  --all                 remove all matching instances")
		return
	}
	if len(args) == 0 {
		fmt.Fprintln(os.Stderr, "Usage: litespm remove <package-id|skill-name|install-id> [--scope user|project] [--all]")
		os.Exit(2)
	}

	var target string
	var scopeFilter string
	var removeAll bool
	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "--scope", "-s":
			if i+1 < len(args) {
				scopeFilter = strings.ToLower(strings.TrimSpace(args[i+1]))
				i++
			} else {
				fmt.Fprintln(os.Stderr, "Error: --scope requires user or project")
				os.Exit(2)
			}
		case "--all":
			removeAll = true
		default:
			if strings.HasPrefix(args[i], "--scope=") {
				scopeFilter = strings.ToLower(strings.TrimSpace(strings.TrimPrefix(args[i], "--scope=")))
			} else if strings.HasPrefix(args[i], "-") {
				fmt.Fprintf(os.Stderr, "Error: unknown flag %q\n", args[i])
				fmt.Fprintln(os.Stderr, "Usage: litespm remove <package-id|skill-name|install-id> [--scope user|project] [--all]")
				os.Exit(2)
			} else if target == "" {
				target = args[i]
			} else {
				fmt.Fprintf(os.Stderr, "Error: unexpected argument %q\n", args[i])
				fmt.Fprintln(os.Stderr, "Usage: litespm remove <package-id|skill-name|install-id> [--scope user|project] [--all]")
				os.Exit(2)
			}
		}
	}
	if target == "" && !removeAll {
		fmt.Fprintln(os.Stderr, "Usage: litespm remove <package-id|skill-name|install-id> [--scope user|project] [--all]")
		os.Exit(2)
	}
	if scopeFilter != "" && scopeFilter != "user" && scopeFilter != "global" && scopeFilter != "project" {
		fmt.Fprintf(os.Stderr, "Error: invalid --scope %q (expected user or project)\n", scopeFilter)
		os.Exit(2)
	}

	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error resolving paths: %v\n", err)
		os.Exit(1)
	}

	// 1. Check state database for an installed MCP server or plugin
	db, err := state.Open(paths.StateDBPath())
	if err == nil {
		defer db.Close()
		var idsToRemove []string
		if removeAll || scopeFilter != "" {
			var scopes []domain.InstallScope
			switch scopeFilter {
			case "user", "global":
				scopes = []domain.InstallScope{domain.ScopeUser}
			case "project":
				scopes = []domain.InstallScope{domain.ScopeProject}
			default:
				scopes = []domain.InstallScope{domain.ScopeUser, domain.ScopeProject}
			}
			for _, sc := range scopes {
				rows, _ := db.ListInstalls(ctx, sc, "")
				for _, rec := range rows {
					if target == "" || rec.InstallID == target || rec.ListingID == target || matchesInstallSlug(rec, target) {
						idsToRemove = append(idsToRemove, rec.InstallID)
					}
				}
			}
		} else if target != "" {
			if installID, rerr := resolveRemoveID(ctx, db, target); rerr == nil && installID != "" {
				idsToRemove = append(idsToRemove, installID)
			}
		}
		if len(idsToRemove) > 0 {
			for _, id := range idsToRemove {
				if err := removeInstalledPackage(ctx, db, paths.DataRoot, id); err != nil {
					fmt.Fprintf(os.Stderr, "Remove failed for %s: %v\n", id, err)
					os.Exit(1)
				}
				fmt.Printf("✓ Removed %s\n", id)
			}
			fmt.Println("  LiteSPM's entries were stripped from the host configs; nodes you edited were kept.")
			if !removeAll {
				return
			}
		}
	}

	// 2. Check the skills ledger for a matching skill
	ledger, err := skills.OpenLedger(skills.LedgerPath(paths.DataRoot))
	if err == nil {
		all, _ := ledger.All()
		cleanTarget := strings.TrimPrefix(target, "skill:")
		for _, e := range all {
			if removeAll || strings.EqualFold(e.SkillName, target) || strings.EqualFold(e.SkillName, cleanTarget) {
				var skillArgs []string
				if cleanTarget != "" {
					skillArgs = append(skillArgs, cleanTarget)
				} else if removeAll {
					skillArgs = append(skillArgs, "--all")
				}
				if scopeFilter == "user" || scopeFilter == "global" {
					skillArgs = append(skillArgs, "-g")
				} else if scopeFilter == "project" {
					skillArgs = append(skillArgs, "-p")
				}
				runSkillsRemove(skillArgs)
				return
			}
		}
	}

	if removeAll {
		return
	}

	// 3. Not found in either
	fmt.Fprintf(os.Stderr, "Remove error: %q was not found in installed packages or skills ledger.\n", target)
	fmt.Fprintln(os.Stderr, "Run 'litespm list' or 'litespm skills list' to view installed items.")
	os.Exit(1)
}

func runAgentCommand(args []string) {
	ctx := context.Background()

	if len(args) == 0 {
		fmt.Println("Usage: litespm agent [list|resolve <id>] [--registry <url>] [--file <path>] [--json]")
		os.Exit(2)
	}
	if args[0] == "--help" || args[0] == "-h" || hasFlag(args, "--help") || hasFlag(args, "-h") {
		fmt.Println("Usage: litespm agent [list|resolve <id>] [--registry <url>] [--file <path>] [--json]")
		return
	}

	sub := args[0]
	if sub != "list" && sub != "resolve" {
		fmt.Printf("Unknown agent subcommand: %s\n", sub)
		os.Exit(2)
	}
	registryURL := agent.RegistryURL
	filePath := ""
	jsonOut := false
	id := ""

	for i := 1; i < len(args); i++ {
		switch args[i] {
		case "--registry":
			if i+1 < len(args) {
				registryURL = args[i+1]
				i++
			}
		case "--file":
			if i+1 < len(args) {
				filePath = args[i+1]
				i++
			}
		case "--json":
			jsonOut = true
		default:
			if id == "" {
				id = args[i]
			}
		}
	}

	var (
		reg *agent.Registry
		err error
	)
	if filePath != "" {
		reg, err = agent.LoadRegistryFile(filePath)
	} else {
		reg, err = agent.FetchRegistry(ctx, nil, registryURL, agent.DefaultMaxRegistryBytes)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to load ACP registry: %v\n", err)
		os.Exit(1)
	}

	adapter := agent.NewACPAdapter()
	target, hasTarget := agent.HostTarget()

	switch sub {
	case "list":
		if jsonOut {
			payload, _ := json.Marshal(reg.Agents)
			fmt.Println(string(payload))
			return
		}

		fmt.Printf("Installable ACP Agents (%d):\n\n", len(reg.Agents))
		fmt.Printf("%-22s %-22s %-12s %s\n", "ID", "NAME", "VERSION", "STRATEGY")
		fmt.Println(strings.Repeat("-", 76))
		for i := range reg.Agents {
			a := reg.Agents[i]
			strategy := "-"
			deprecated := agent.IsDeprecated(a.ID)
			if hasTarget {
				if spec, rerr := adapter.Resolve(a, target, ""); rerr == nil {
					strategy = spec.Strategy
				}
			}
			marker := ""
			if deprecated {
				marker = "  [deprecated]"
			}
			fmt.Printf("%-22s %-22s %-12s %s%s\n", a.ID, truncate(a.Name, 22), a.Version, strategy, marker)
		}

	case "resolve":
		if id == "" {
			fmt.Println("Usage: litespm agent resolve <id>")
			os.Exit(2)
		}
		a, ok := reg.FindAgent(id)
		if !ok {
			fmt.Fprintf(os.Stderr, "Unknown ACP agent: %s\n", id)
			os.Exit(1)
		}
		if !hasTarget {
			fmt.Fprintf(os.Stderr, "No ACP distribution target for %s/%s\n", runtime.GOOS, runtime.GOARCH)
			os.Exit(1)
		}

		paths, err := config.ResolvePlatformPaths()
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error resolving paths: %v\n", err)
			os.Exit(1)
		}
		binaryDir := filepath.Join(paths.DataRoot, "agents", a.ID)
		spec, rerr := adapter.Resolve(*a, target, binaryDir)
		if rerr != nil {
			fmt.Fprintf(os.Stderr, "Failed to resolve %s: %v\n", id, rerr)
			os.Exit(1)
		}

		if jsonOut {
			payload, _ := json.Marshal(spec)
			fmt.Println(string(payload))
			return
		}
		fmt.Printf("Agent:     %s (%s v%s)\n", a.Name, a.ID, a.Version)
		fmt.Printf("Target:    %s\n", target)
		fmt.Printf("Strategy:  %s\n", spec.Strategy)
		fmt.Printf("Executable:%s\n", spec.Executable)
		if len(spec.Args) > 0 {
			fmt.Printf("Args:      %s\n", strings.Join(spec.Args, " "))
		}
		if spec.Archive != "" {
			fmt.Printf("Archive:   %s\n", spec.Archive)
			fmt.Printf("SHA-256:   %s\n", spec.SHA256)
		}
		if len(spec.Env) > 0 {
			fmt.Printf("Env:       %d variable(s)\n", len(spec.Env))
		}
		if spec.Deprecated {
			fmt.Println("Warning:   this agent is deprecated upstream")
		}
		for _, note := range spec.Notes {
			fmt.Printf("Note:      %s\n", note)
		}

	default:
		fmt.Printf("Unknown agent subcommand: %s\n", sub)
		os.Exit(2)
	}
}

func truncate(s string, max int) string {
	// Width-aware, not byte-aware: a wide glyph or a multi-byte rune must not
	// be split, and a terminal cell budget is not a byte budget.
	return skills.TruncateToWidth(s, max)
}

// searchOptions is the parsed command line for `litespm search`.
type searchOptions struct {
	query string
	// json emits the machine-readable document instead of the table. It exists
	// because something finally needs it: the Pi companion extension's
	// /marketplace panel reads it, and a table is not an interface.
	json bool
	// limit bounds the result set. The default matches the table's historical
	// 25; a caller that filters client-side asks for more in one call.
	limit int
	// installable keeps only rows `litespm install` accepts (the same
	// predicate `marketplace rows --installable` uses), in the table and in
	// --json alike.
	installable bool
}

// searchCandidateCap is how many ranked rows runSearch pulls from the catalog
// when it has to reorder or filter by installability: the limit is applied
// after that step, so a page of installable rows is not starved by a run of
// listing-only rows ranked above them.
const searchCandidateCap = 500

// searchSynopsis is the short usage shown with a search usage error.
const searchSynopsis = "Usage: litespm search <query> [--installable] [--json] [--limit <n>]"

// partitionInstallable is a stable partition: installable rows first, each
// band keeping the catalog's relevance order. It does not touch the input.
func partitionInstallable(results []*catalog.SearchResult) []*catalog.SearchResult {
	return partitionInstallableWithClient(results, nil)
}

func partitionInstallableWithClient(results []*catalog.SearchResult, cat *catalog.Client) []*catalog.SearchResult {
	isInst := func(l *domain.Listing) bool {
		if cat != nil {
			return cat.IsListingInstallable(l)
		}
		return l.IsInstallable()
	}
	out := make([]*catalog.SearchResult, 0, len(results))
	for _, r := range results {
		if isInst(r.Listing) {
			out = append(out, r)
		}
	}
	for _, r := range results {
		if !isInst(r.Listing) {
			out = append(out, r)
		}
	}
	return out
}

// filterInstallable keeps the installable rows, in order.
func filterInstallable(results []*catalog.SearchResult) []*catalog.SearchResult {
	return filterInstallableWithClient(results, nil)
}

func filterInstallableWithClient(results []*catalog.SearchResult, cat *catalog.Client) []*catalog.SearchResult {
	isInst := func(l *domain.Listing) bool {
		if cat != nil {
			return cat.IsListingInstallable(l)
		}
		return l.IsInstallable()
	}
	out := make([]*catalog.SearchResult, 0, len(results))
	for _, r := range results {
		if isInst(r.Listing) {
			out = append(out, r)
		}
	}
	return out
}

// searchGlyphsUnicode decides whether the install-status column may use ✓/–.
// getenv is injected for tests. ASCII is the answer under NO_COLOR, TERM=dumb,
// a non-UTF-8 locale, and on Windows outside a terminal known to render
// UTF-8 (Windows Terminal, VS Code), where redirected output is usually in a
// legacy code page.
func searchGlyphsUnicode(getenv func(string) string, goos string) bool {
	if _, set := lookupNonEmpty(getenv, "NO_COLOR"); set {
		return false
	}
	if strings.EqualFold(strings.TrimSpace(getenv("TERM")), "dumb") {
		return false
	}
	for _, key := range []string{"LC_ALL", "LC_CTYPE", "LANG"} {
		if v, ok := lookupNonEmpty(getenv, key); ok {
			lv := strings.ToLower(v)
			return strings.Contains(lv, "utf-8") || strings.Contains(lv, "utf8")
		}
	}
	if goos == "windows" {
		_, wt := lookupNonEmpty(getenv, "WT_SESSION")
		_, vs := lookupNonEmpty(getenv, "TERM_PROGRAM")
		return wt || vs
	}
	return false
}

func lookupNonEmpty(getenv func(string) string, key string) (string, bool) {
	v := strings.TrimSpace(getenv(key))
	return v, v != ""
}

// searchStatusLabel is the install-status cell for one row.
func searchStatusLabel(l *domain.Listing, unicode bool) string {
	return searchStatusLabelFor(l.IsInstallable(), unicode)
}

func searchStatusLabelFor(installable, unicode bool) string {
	switch {
	case installable && unicode:
		return "✓ installable"
	case installable:
		return "+ installable"
	case unicode:
		return "– listing only"
	default:
		return "- listing only"
	}
}

func formatCompactStars(n int) string {
	if n <= 0 {
		return "—"
	}
	if n >= 1_000_000 {
		return fmt.Sprintf("%.1fM", float64(n)/1_000_000)
	}
	if n >= 1_000 {
		return fmt.Sprintf("%.1fk", float64(n)/1_000)
	}
	return strconv.Itoa(n)
}

// writeSearchTable renders the human result table. Rows are already in final
// order. The full id stays on its own line: it is the only string
// `litespm install` accepts, so it is printed whole.
func writeSearchTable(w io.Writer, results []*catalog.SearchResult, unicode bool) {
	writeSearchTableWithClient(w, results, unicode, nil)
}

func writeSearchTableWithClient(w io.Writer, results []*catalog.SearchResult, unicode bool, cat *catalog.Client) {
	isInst := func(l *domain.Listing) bool {
		if cat != nil {
			return cat.IsListingInstallable(l)
		}
		return l.IsInstallable()
	}
	installable := 0
	for _, r := range results {
		if isInst(r.Listing) {
			installable++
		}
	}
	fmt.Fprintf(w, "Found %d capabilities (%d installable):\n\n", len(results), installable)
	header := []string{"NAME / ID", "KIND", "PUBLISHER", "STARS", "STATUS", "SUMMARY"}
	rows := make([][]string, 0, len(results)*2)
	for _, res := range results {
		publisher := res.Listing.PublisherClaim.Name
		if publisher == "" {
			publisher = "community"
		}
		starsCol := formatCompactStars(res.Listing.VerificationSummary.ScoreStars)
		if res.Listing.VerificationSummary.ScoreStars > 0 && unicode {
			starsCol = "★ " + starsCol
		}
		rows = append(rows, []string{
			truncate(res.Listing.Name, 28),
			strings.ToUpper(string(res.Listing.Kind)),
			truncate(publisher, 15),
			starsCol,
			searchStatusLabelFor(isInst(res.Listing), unicode),
			truncate(res.Listing.Summary, 38),
		})
		rows = append(rows, []string{"  " + res.Listing.ID})
	}
	writeTable(w, "", header, rows)
	if installable < len(results) {
		fmt.Fprintln(w, "\nlisting only = searchable metadata; `litespm install` refuses it. Add --installable to hide those rows.")
	}
}

// writeSearchHint is what a bare `litespm search` prints instead of dumping
// the whole index alphabetically.
func writeSearchHint(w io.Writer) {
	fmt.Fprintln(w, "Tell me what to search for.")
	fmt.Fprintln(w, searchSynopsis)
	fmt.Fprintln(w, "")
	fmt.Fprintln(w, "Try:")
	fmt.Fprintln(w, "  litespm search github")
	fmt.Fprintln(w, "  litespm search postgres --installable")
	fmt.Fprintln(w, "  litespm marketplace          # browse everything in the browser")
}

// searchQueryArgs turns the words after `search` into a query, and honours the
// two flags this command has.
//
// It refuses any other flag-shaped word instead of folding it into the query,
// because the alternative is worse than an error: `litespm search github
// --frozen` used to search the literal string "github --frozen", the fuzzy
// index still matched github rows, and the user got a plausible answer that
// silently ignored what they asked for.
func searchQueryArgs(args []string) (searchOptions, error) {
	opts := searchOptions{limit: 25}
	var words []string
	rest := args
	for len(rest) > 0 {
		arg := rest[0]
		rest = rest[1:]
		switch arg {
		case "--help", "-h":
			runHelp([]string{"search"})
			os.Exit(0)
		case "--json":
			opts.json = true
		case "--installable":
			opts.installable = true
		case "--limit":
			if len(rest) == 0 {
				return opts, fmt.Errorf("--limit needs a number between 1 and 500")
			}
			value := rest[0]
			rest = rest[1:]
			n, err := strconv.Atoi(value)
			if err != nil || n < 1 || n > 500 {
				return opts, fmt.Errorf("--limit must be a number between 1 and 500 (got %q)", value)
			}
			opts.limit = n
		default:
			if strings.HasPrefix(arg, "-") {
				return opts, fmt.Errorf("search takes --installable, --json and --limit (got %q)", arg)
			}
			words = append(words, arg)
		}
	}
	opts.query = strings.Join(words, " ")
	return opts, nil
}

// searchResultRow is one row of the `--json` document. It is deliberately
// smaller than domain.Listing: a consumer needs identity, what it is, who
// claims it, and whether it can be installed — not the whole provenance record.
type searchResultRow struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Kind           string `json:"kind"`
	Publisher      string `json:"publisher"`
	Summary        string `json:"summary"`
	Version        string `json:"version,omitempty"`
	Installability string `json:"installability,omitempty"`
	Stars          int    `json:"stars,omitempty"`
}

// searchDocument is the `litespm search --json` payload (schema
// litespm-search/v1). `indexCount` is the size of the local index, so a
// consumer can tell "no match" from "empty index" without a second call.
type searchDocument struct {
	Schema     string            `json:"schema"`
	Query      string            `json:"query"`
	Count      int               `json:"count"`
	IndexCount int               `json:"indexCount"`
	Results    []searchResultRow `json:"results"`
}

func runSearch(opts searchOptions) {
	// A bare `litespm search` used to dump the index alphabetically. For a
	// person that is noise; say what to type instead. --json keeps answering
	// an empty query (a client such as the Pi panel may rely on it).
	if !opts.json && strings.TrimSpace(opts.query) == "" {
		writeSearchHint(os.Stdout)
		return
	}
	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: failed to resolve platform paths: %v\n", err)
		os.Exit(1)
	}

	cfg, _ := config.LoadCurrentConfig()
	regURL := registryURLOf(cfg)

	catClient := catalog.NewClientWithTimeout(regURL, paths.DataRoot, catalogTimeoutOf(cfg), nil)

	// --json keeps the catalog's own order and cut unless --installable asks
	// for a filter. The human table reorders (installable first), so both
	// that and the filter need the wider candidate set before the limit.
	var results []*catalog.SearchResult
	if opts.json && !opts.installable {
		results = catClient.Search(opts.query, catalog.SearchOptions{Limit: opts.limit})
	} else {
		results = catClient.Search(opts.query, catalog.SearchOptions{Limit: searchCandidateCap})
		if opts.installable {
			results = filterInstallableWithClient(results, catClient)
		} else if !opts.json {
			results = partitionInstallableWithClient(results, catClient)
		}
		if len(results) > opts.limit {
			results = results[:opts.limit]
		}
	}

	if opts.json {
		doc := searchDocument{
			Schema:     "litespm-search/v1",
			Query:      opts.query,
			Count:      len(results),
			IndexCount: catClient.Count(),
			Results:    make([]searchResultRow, 0, len(results)),
		}
		for _, res := range results {
			row := searchResultRow{
				ID:             res.Listing.ID,
				Name:           res.Listing.Name,
				Kind:           string(res.Listing.Kind),
				Publisher:      res.Listing.PublisherClaim.Name,
				Summary:        res.Listing.Summary,
				Installability: string(res.Listing.Installability),
				Stars:          res.Listing.VerificationSummary.ScoreStars,
			}
			if row.Publisher == "" {
				row.Publisher = "community"
			}
			if len(res.Listing.Versions) > 0 {
				row.Version = res.Listing.Versions[0].Version
			}
			doc.Results = append(doc.Results, row)
		}
		encoded, encErr := json.MarshalIndent(doc, "", "  ")
		if encErr != nil {
			fmt.Fprintf(os.Stderr, "Fatal: encode search results: %v\n", encErr)
			os.Exit(1)
		}
		fmt.Println(string(encoded))
		return
	}

	if len(results) == 0 {
		if catClient.Count() == 0 {
			fmt.Printf("No capabilities found: the local catalog index is empty.\n")
			fmt.Println("Run 'litespm catalog sync' to populate it from the registry.")
			return
		}
		fmt.Printf("No capabilities found matching %q.\n", opts.query)
		if opts.installable {
			fmt.Println("  - Only installable rows were requested; try again without --installable to see listing-only matches.")
		}
		fmt.Printf("  - Try searching skills directly: litespm skills find %s\n", opts.query)
		fmt.Println("  - Popular keywords: github, postgres, playwright, pdf, memory, security")
		fmt.Println("  - Or browse by category: litespm marketplace")
		return
	}

	writeSearchTableWithClient(os.Stdout, results, searchGlyphsUnicode(os.Getenv, runtime.GOOS), catClient)
}

// installFlags holds the parsed command line for `litespm install`.
type installFlags struct {
	listingID  string
	listingIDs []string
	version    string
	scope      domain.InstallScope
	// scopeSet records an explicit --scope, so --workspace can refuse to
	// contradict a deliberate `--scope user` instead of quietly overriding it.
	scopeSet bool
	// workspace is the project directory a project-scope install targets
	// (--workspace/-w). It implies --scope project and names the workspace the
	// install row and its read-back are bound to. Empty means "the current
	// directory" for a project install, and "no project context" for a user
	// one.
	workspace string
	showHelp  bool
	// hosts names the agent hosts to register an MCP server or plugin with.
	// Empty means every host whose LiteSPM bridge verifies as registered.
	// `--agent` names the same thing; both flags feed this set for those kinds.
	hosts []string
	// agents names the skill targets of the install (repeatable). Each value is
	// a skills target id (`internal/skills.AgentTargets`) or "*". Empty means
	// the agents detected on this machine; either way the resolved directories
	// are sealed into the plan before anything is written.
	agents []string
	// allDetected is the explicit spelling of the detected default. It is
	// recorded rather than inferred, so a script can say which of the two
	// target choices it made.
	allDetected bool
	// envNames are environment variable NAMES to forward to the server. Names
	// only, never values: the config gets a reference the host expands, so a
	// secret never passes through LiteSPM.
	envNames []string
	// force replaces an entry of the same name instead of refusing.
	force bool
	// frozen installs strictly from litespm.lock: the version comes from the
	// lock and any lock/manifest drift fails with LPSM-LOCK-DRIFT (ARCH/32 §4).
	frozen bool
	// dryRun builds and prints the exact plan — effects, target files and
	// directories, sealed artifact — then exits without recording a plan,
	// consuming an approval or writing anything.
	dryRun bool
	// yes is the scripted answer to the pre-write confirmation a terminal
	// install shows. A non-interactive run never asks in the first place.
	yes bool
	// allowPartial acknowledges that a plugin install may deliver only the
	// components this build projects, skipping the host-specific ones. Without
	// it such an install is refused before any write (LPSM-INSTALL-PARTIAL).
	// Only a plugin can be partial, so the flag is refused for other kinds
	// rather than silently doing nothing.
	allowPartial bool
	// only filters bundle items by capability kind (all, mcp, skills, plugins).
	only string
}

const installUsage = "Usage: litespm install <listing-id|bundle:<id>> [--version <ver>] [--scope user|project]\n" +
	"                     [--workspace <dir>] [--agent <id>]... [--all-detected] [--only all|mcp|skills]\n" +
	"                     [--host <host-id>]... [--env <VAR>]... [--force] [--frozen] [--dry-run] [--yes]\n" +
	"                     [--allow-partial]\n\n" +
	"  --scope  user installs for this machine; project installs for one project\n" +
	"           directory (the current directory, or --workspace).\n" +
	"  --workspace <dir>\n" +
	"           the project directory a project-scope install targets. It implies\n" +
	"           --scope project (an explicit `--scope user` alongside it is a\n" +
	"           contradiction and is refused). The directory is the workspace\n" +
	"           identity: the same directory is the same workspace for every\n" + "           install and every read that names it.\n" +
	"  --agent  install into exactly this agent (repeatable). A skill takes a skills\n" +
	"           target id; an MCP server or plugin takes a host id. '*' expands to\n" +
	"           every known skills target — it is not a host wildcard, so an MCP\n" +
	"           server or plugin must name host ids. The resolved destinations are\n" +
	"           sealed into the plan, so\n" +
	"           naming one agent never writes another. Default for a skill: the agents\n" +
	"           detected on this machine. Default for an MCP server/plugin: every host\n" +
	"           where 'litespm host setup' has been run.\n" +
	"  --host   the older spelling of --agent for MCP servers and plugins (repeatable).\n" +
	"           Accepted for a skill too; it means the same thing there.\n" +
	"  --all-detected\n" +
	"           every agent detected on this machine. This is what an empty --agent\n" +
	"           already means for a skill; the flag makes that choice explicit. It\n" +
	"           contradicts --agent/--host and is refused alongside either.\n" +
	"  --env    forward this environment VARIABLE NAME to the server (repeatable). The\n" +
	"           host config records a reference such as ${VAR}, never the value, so the\n" +
	"           secret stays in the environment your agent was started in. Export it\n" +
	"           before starting the agent; a value in the config is not needed.\n" +
	"  --force  replace an existing entry with the same name instead of refusing.\n" +
	"  --frozen install strictly from litespm.lock: the version is the locked one, with\n" +
	"           no resolution; a missing, stale or edited lock fails LPSM-LOCK-DRIFT.\n" + "  --dry-run\n" +
	"           print the plan the install would run — effects, every target file and\n" +
	"           skills directory, the sealed artifact and version — then stop. No plan is\n" +
	"           recorded, no approval is consumed, and nothing on this machine changes.\n" +
	"  --yes    skip the confirmation an interactive install shows. In a terminal the\n" +
	"           plan is printed and you are asked before anything is written; --yes\n" +
	"           answers that in advance. A piped or CI run never asks at all, so\n" +
	"           scripts are unaffected either way.\n" +
	"  --allow-partial\n" +
	"           acknowledge a plugin installing only part of itself. A plugin may declare\n" +
	"           commands, hooks, subagents or LSP servers, which LiteSPM has no adapter to\n" +
	"           install; without this flag such an install is refused with the classes it\n" +
	"           would skip and nothing is written. Plugins only — other kinds cannot be\n" +
	"           partial, so the flag is refused there."

// parseInstallFlags parses `litespm install` arguments strictly: unknown
// flags, missing flag values, an out-of-range --scope, extra positional
// arguments, and a missing listing id are all errors (the caller exits 2).
// `--help`/`-h` is reported separately so it can exit 0.
func parseInstallFlags(args []string) (installFlags, error) {
	flags := installFlags{scope: domain.ScopeUser}
	positional := 0

	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch arg {
		case "--help", "-h":
			flags.showHelp = true
			return flags, nil
		case "--version", "-v":
			if i+1 >= len(args) {
				return flags, fmt.Errorf("flag %s requires a value", arg)
			}
			i++
			flags.version = args[i]
		case "--scope", "-s":
			if i+1 >= len(args) {
				return flags, fmt.Errorf("flag %s requires a value", arg)
			}
			i++
			scope := domain.InstallScope(args[i])
			if scope != domain.ScopeUser && scope != domain.ScopeProject {
				return flags, fmt.Errorf("invalid --scope %q: must be %s or %s", args[i], domain.ScopeUser, domain.ScopeProject)
			}
			flags.scope = scope
			flags.scopeSet = true
		case "--workspace", "-w":
			if i+1 >= len(args) {
				return flags, fmt.Errorf("flag %s requires a value", arg)
			}
			i++
			if strings.TrimSpace(args[i]) == "" {
				return flags, fmt.Errorf("flag %s requires a project directory", arg)
			}
			flags.workspace = args[i]
		case "--host":
			if i+1 >= len(args) {
				return flags, fmt.Errorf("flag %s requires a value", arg)
			}
			i++
			flags.hosts = append(flags.hosts, args[i])
		case "--agent", "-a":
			if i+1 >= len(args) {
				return flags, fmt.Errorf("flag %s requires a value", arg)
			}
			i++
			value := strings.TrimSpace(args[i])
			if value == "" {
				return flags, fmt.Errorf("flag %s requires an agent id", arg)
			}
			flags.agents = append(flags.agents, strings.ToLower(value))
		case "--all-detected":
			flags.allDetected = true
		case "--env":
			if i+1 >= len(args) {
				return flags, fmt.Errorf("flag %s requires a value", arg)
			}
			i++
			flags.envNames = append(flags.envNames, args[i])
		case "--force", "-f":
			flags.force = true
		case "--yes", "-y":
			flags.yes = true
		case "--frozen":
			flags.frozen = true
		case "--dry-run":
			flags.dryRun = true
		case "--allow-partial":
			flags.allowPartial = true
		case "--only":
			if i+1 >= len(args) {
				return flags, fmt.Errorf("flag %s requires a value (all, mcp, or skills)", arg)
			}
			i++
			norm, nerr := bundle.NormalizeOnly(args[i])
			if nerr != nil {
				return flags, nerr
			}
			flags.only = norm
		default:
			if strings.HasPrefix(arg, "--only=") {
				norm, nerr := bundle.NormalizeOnly(strings.TrimPrefix(arg, "--only="))
				if nerr != nil {
					return flags, nerr
				}
				flags.only = norm
				continue
			}
			if strings.HasPrefix(arg, "-") {
				return flags, fmt.Errorf("unknown flag %q", arg)
			}
			positional++
			flags.listingIDs = append(flags.listingIDs, arg)
			if flags.listingID == "" {
				flags.listingID = arg
			}
		}
	}

	// --workspace implies a project install. A deliberate `--scope user`
	// alongside it is a contradiction, not something to silently override:
	// the user asked for two different targets.
	if flags.workspace != "" {
		if flags.scopeSet && flags.scope != domain.ScopeProject {
			return flags, fmt.Errorf("--workspace %s targets a project, but --scope %s was given: use one, or --scope project", flags.workspace, flags.scope)
		}
		flags.scope = domain.ScopeProject
	}

	// "exactly these agents" and "every detected agent" are opposite requests.
	// Accepting both would leave the target set to an implementation detail, so
	// the contradiction is a usage error before any plan exists.
	if flags.allDetected && (len(flags.agents) > 0 || len(flags.hosts) > 0) {
		return flags, fmt.Errorf("--all-detected means every detected agent, so it cannot be combined with --agent/--host: name the targets, or ask for all of them, not both")
	}

	if len(flags.listingIDs) == 0 {
		return flags, fmt.Errorf("missing <listing-id>")
	}
	return flags, nil
}

func runSkillsAddFromInstall(flags installFlags) {
	skillsArgs := []string{flags.listingID}
	if flags.yes {
		skillsArgs = append(skillsArgs, "--yes")
	}
	if flags.force {
		skillsArgs = append(skillsArgs, "--force")
	}
	if flags.dryRun {
		skillsArgs = append(skillsArgs, "--dry-run")
	}
	if flags.allDetected {
		skillsArgs = append(skillsArgs, "--all-detected")
	}
	if flags.scope == domain.ScopeProject {
		skillsArgs = append(skillsArgs, "--scope", "project")
	} else if flags.scope == domain.ScopeUser && flags.scopeSet {
		skillsArgs = append(skillsArgs, "--scope", "global")
	}
	for _, a := range flags.agents {
		skillsArgs = append(skillsArgs, "--agent", a)
	}
	for _, h := range flags.hosts {
		skillsArgs = append(skillsArgs, "--agent", h)
	}
	runSkillsAdd(skillsArgs)
}

func runInstall(args []string) {
	// `litespm install remove <installId>` shares the parser's first word but
	// is the opposite operation: the terminal counterpart of the install.remove
	// RPC, routed through the same ledger-driven symmetric removal.
	if len(args) > 0 && args[0] == "remove" {
		runInstallRemove(args[1:])
		return
	}
	flags, err := parseInstallFlags(args)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Install error: %v\n", err)
		fmt.Println(installUsage)
		os.Exit(2)
	}
	if flags.showHelp {
		fmt.Println(installUsage)
		return
	}

	// Batch installation support: install multiple capabilities in sequence
	if len(flags.listingIDs) > 1 {
		fmt.Printf("Batch installing %d capabilities...\n", len(flags.listingIDs))
		var failed []string
		for i, id := range flags.listingIDs {
			fmt.Printf("\n[%d/%d] Installing %s...\n", i+1, len(flags.listingIDs), id)
			var singleArgs []string
			singleArgs = append(singleArgs, id)
			for _, a := range args {
				isPos := false
				for _, pid := range flags.listingIDs {
					if a == pid {
						isPos = true
						break
					}
				}
				if !isPos {
					singleArgs = append(singleArgs, a)
				}
			}
			exe, eerr := os.Executable()
			if eerr != nil {
				exe = "litespm"
			}
			cmd := exec.Command(exe, append([]string{"install"}, singleArgs...)...)
			cmd.Stdin = os.Stdin
			cmd.Stdout = os.Stdout
			cmd.Stderr = os.Stderr
			cmd.Env = os.Environ()
			if err := cmd.Run(); err != nil {
				failed = append(failed, id)
			}
		}
		if len(failed) > 0 {
			fmt.Fprintf(os.Stderr, "\nBatch install completed with %d error(s): %s\n", len(failed), strings.Join(failed, ", "))
			os.Exit(1)
		}
		fmt.Printf("\n✓ All %d capabilities installed successfully.\n", len(flags.listingIDs))
		return
	}

	// Automatic bundle ID prefixing: `litespm install office-documents` -> `bundle:office-documents`
	if !strings.HasPrefix(flags.listingID, "bundle:") {
		if _, ok := bundle.Items(flags.listingID); ok {
			flags.listingID = "bundle:" + flags.listingID
		}
	}

	// Smart Routing: Direct URLs, SSH remotes, or local directories route directly to skills add
	if strings.HasPrefix(flags.listingID, "https://") || strings.HasPrefix(flags.listingID, "git@") ||
		strings.HasPrefix(flags.listingID, "./") || strings.HasPrefix(flags.listingID, "../") ||
		strings.HasPrefix(flags.listingID, "~/") {
		runSkillsAddFromInstall(flags)
		return
	}

	// A bundle is an editorial list of catalog ids. One command expands it into
	// individual installs; every item still goes through the same plan,
	// approval, policy and journal path as a single install, so this is a
	// convenience wrapper rather than a second installer.
	if strings.HasPrefix(flags.listingID, "bundle:") {
		bundleID := strings.TrimPrefix(flags.listingID, "bundle:")
		items, ok := bundle.Items(bundleID)
		if !ok {
			ids := bundle.IDs()
			sort.Strings(ids)
			fmt.Fprintf(os.Stderr, "Install error: unknown bundle %q. Known bundles: %s\n", bundleID, strings.Join(ids, ", "))
			os.Exit(2)
		}
		if flags.version != "" || flags.frozen {
			fmt.Fprintln(os.Stderr, "Install error: --version and --frozen apply to one listing, not to a bundle")
			os.Exit(2)
		}
		if flags.only != "" {
			filtered, ferr := bundle.FilterByKind(items, flags.only)
			if ferr != nil {
				fmt.Fprintf(os.Stderr, "Install error: %v\n", ferr)
				os.Exit(2)
			}
			items = filtered
		}
		if len(items) == 0 {
			if flags.only != "" {
				fmt.Fprintf(os.Stderr, "Install error: bundle %s has no %s items\n", bundleID, flags.only)
			} else {
				fmt.Fprintln(os.Stderr, "Install error: bundle has no items")
			}
			os.Exit(1)
		}
		// Preflight the whole bundle before running any child install. A bundle
		// that contains a discovery-only or unknown listing is refused up front,
		// so one command never starts and then stops halfway because of an item
		// that could have been known before the first write.
		prePaths, perrPaths := config.ResolvePlatformPaths()
		if perrPaths != nil {
			fmt.Fprintf(os.Stderr, "Install error: resolve paths: %v\n", perrPaths)
			os.Exit(1)
		}
		cfg0, _ := config.LoadCurrentConfig()
		regURL0 := registryURLOf(cfg0)
		preClient := catalog.NewClientWithTimeout(regURL0, prePaths.DataRoot, catalogTimeoutOf(cfg0), nil)
		for _, item := range items {
			row, perr := preClient.GetListing(item)
			if perr != nil {
				fmt.Fprintf(os.Stderr, "Install error: bundle item %s is not in the local catalog index\n", item)
				os.Exit(2)
			}
			if refusal := installKindRefusal(row); refusal != nil {
				fmt.Fprintf(os.Stderr, "Install error: bundle item %s: %v\n", item, refusal)
				os.Exit(2)
			}
			if !row.IsInstallable() {
				if row.Kind == domain.KindSkill && strings.TrimSpace(row.Source.URL) != "" {
					// A skill with an upstream repository source is installable in a curated bundle
				} else {
					fmt.Fprintf(os.Stderr, "Install error: bundle item %s is discovery-only; a bundle cannot include it\n", item)
					os.Exit(2)
				}
			}
		}
		if flags.only != "" {
			fmt.Printf("Bundle %s (--only %s): %d capabilities\n", bundleID, flags.only, len(items))
		} else {
			fmt.Printf("Bundle %s: %d capabilities\n", bundleID, len(items))
		}
		for _, id := range items {
			fmt.Printf("  • %s\n", id)
		}
		if !flags.dryRun && !flags.yes && installConfirmWanted(flags) {
			in := interactiveStdin()
			ok, cerr := confirmInstallPrompt(in, os.Stdout)
			if cerr != nil || !ok {
				fmt.Println("Nothing was written: the bundle plan was not confirmed.")
				return
			}
		}
		exe, eerr := os.Executable()
		if eerr != nil {
			exe = "litespm"
		}
		// Each child gets its own plan and approval; --yes answers the wrapper's
		// already-given confirmation and never skips the installer's own gate.
		pass := []string{"install"}
		for i := 0; i < len(args); i++ {
			a := args[i]
			if a == "--only" {
				i++ // skip value
				continue
			}
			if strings.HasPrefix(a, "--only=") {
				continue
			}
			if a != flags.listingID && a != bundleID {
				pass = append(pass, a)
			}
		}
		if flags.dryRun {
			pass = append(pass, "--dry-run")
		} else if !containsString(pass, "--yes") && !containsString(pass, "-y") {
			pass = append(pass, "--yes")
		}
		for _, id := range items {
			cmdArgs := append([]string(nil), pass...)
			// items are inserted after the command, ahead of the flags.
			cmdArgs = append([]string{"install", id}, cmdArgs[1:]...)
			cmd := exec.Command(exe, cmdArgs...)
			cmd.Stdin, cmd.Stdout, cmd.Stderr, cmd.Env = os.Stdin, os.Stdout, os.Stderr, os.Environ()
			if err := cmd.Run(); err != nil {
				fmt.Fprintf(os.Stderr, "Bundle stopped: %s failed: %v\n", id, err)
				os.Exit(1)
			}
		}
		fmt.Printf("✓ Bundle %s complete (%d capabilities)\n", bundleID, len(items))
		return
	}

	// A project install is bound to a workspace, and the workspace is an
	// absolute directory: --workspace names it, otherwise the invoking
	// process's working directory does. An unusable root is a usage error (2),
	// resolved here so no plan, host config or state row is created for a
	// directory that is not real. A user-scope install carries no project root
	// at all (the workspace fields stay empty), which is what keeps the two
	// scopes separable.
	projectRoot := ""
	if flags.scope == domain.ScopeProject {
		requested := flags.workspace
		if requested == "" {
			cwd, werr := os.Getwd()
			if werr != nil {
				fmt.Fprintf(os.Stderr, "Install error: resolve the project directory: %v\n", werr)
				fmt.Println(installUsage)
				os.Exit(2)
			}
			requested = cwd
		}
		abs, perr := resolveProjectDir(requested)
		if perr != nil {
			fmt.Fprintf(os.Stderr, "Install error: project directory %s: %v\n", requested, perr)
			fmt.Println(installUsage)
			os.Exit(2)
		}
		projectRoot = abs
	}

	// --frozen resolves the version from litespm.lock before anything else:
	// fail closed (LPSM-LOCK-DRIFT) on a missing/stale/edited lock or a
	// listing the lock does not carry, then pin flags.version to the locked
	// version so every downstream consumer installs exactly that — no
	// resolution, no silent add/remove (ARCH/32 §4).
	if flags.frozen {
		cwd, werr := os.Getwd()
		if werr != nil {
			fmt.Fprintf(os.Stderr, "Install failed: resolve working directory: %v\n", werr)
			os.Exit(1)
		}
		lockedVersion, ferr := frozenVersionFor(cwd, flags.listingID, flags.version)
		if ferr != nil {
			fmt.Fprintf(os.Stderr, "Install failed: %v\n", ferr)
			os.Exit(1)
		}
		flags.version = lockedVersion
	}

	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: failed to resolve platform paths: %v\n", err)
		os.Exit(1)
	}

	if err := paths.EnsureDirectories(); err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: failed to initialize storage directories: %v\n", err)
		os.Exit(1)
	}

	db, err := state.Open(paths.StateDBPath())
	if err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: failed to open state database: %v\n", err)
		os.Exit(1)
	}
	defer db.Close()

	ctx := context.Background()

	// Resolve the listing from the local catalog index so the install can route
	// by kind. A skill installs as files through the skills ledger; every other
	// kind needs an artifact the catalog does not carry yet and fails closed.
	cfg, _ := config.LoadCurrentConfig()
	regURL := registryURLOf(cfg)
	catClient := catalog.NewClientWithTimeout(regURL, paths.DataRoot, catalogTimeoutOf(cfg), nil)

	if terminalUIAvailable(os.Stdin, os.Stdout) {
		subtitle := "install"
		if flags.dryRun {
			subtitle = "install (dry run)"
		}
		fmt.Printf("%s\n  %s\n", uiCompactHeader(subtitle), uiDim.Render(flags.listingID))
	} else if flags.dryRun {
		fmt.Printf("Planning (dry run) %s...\n", flags.listingID)
	} else {
		fmt.Printf("Resolving and installing %s...\n", flags.listingID)
	}
	listing, listingErr := catClient.GetListing(flags.listingID)
	if listingErr != nil {
		// Shorthand resolution: e.g. "anthropics/pdf" -> "skill:anthropics:pdf"
		if strings.Contains(flags.listingID, "/") && !strings.Contains(flags.listingID, ":") {
			candidate := "skill:" + strings.ReplaceAll(flags.listingID, "/", ":")
			if row, err := catClient.GetListing(candidate); err == nil {
				flags.listingID = candidate
				listing = row
				listingErr = nil
			} else {
				// Not a catalog ID: route to skills add!
				runSkillsAddFromInstall(flags)
				return
			}
		} else if !strings.Contains(flags.listingID, ":") {
			// Short-slug alias resolution: e.g. "firecrawl-mcp-server" or "context7"
			needle := strings.ToLower(strings.TrimSpace(flags.listingID))
			hits := partitionInstallableWithClient(catClient.Search(flags.listingID, catalog.SearchOptions{Limit: 25}), catClient)
			for _, hit := range hits {
				if hit == nil || hit.Listing == nil {
					continue
				}
				l := hit.Listing
				lid := strings.ToLower(l.ID)
				if strings.EqualFold(l.Name, needle) ||
					strings.HasSuffix(lid, ":"+needle) ||
					strings.HasSuffix(lid, "/"+needle) ||
					strings.HasSuffix(lid, "-"+needle) {
					flags.listingID = l.ID
					listing = l
					listingErr = nil
					break
				}
			}
		}
	}
	if listingErr != nil {
		msg := fmt.Sprintf("listing %s is not in the local catalog index", flags.listingID)
		if catClient.Count() == 0 {
			msg += "; run 'litespm catalog sync' first"
		}
		auditCLIInstall(ctx, db, flags.listingID, "", "deny", "refused", msg)
		fmt.Fprintf(os.Stderr, "Install failed: %s\n", msg)
		os.Exit(1)
	}

	// Kind gate first: a kind with no wired install path is refused before
	// anything is planned or approved, with the reason that is actually true
	// (no fetch path), not the provenance wording below.
	if refusal := installKindRefusal(listing); refusal != nil {
		auditCLIInstall(ctx, db, flags.listingID, "", "deny", "refused", refusal.Error())
		printInstallFailure(os.Stderr, refusal)
		os.Exit(1)
	}

	// --allow-partial is a plugin acknowledgement: skills and MCP servers are
	// installed whole or refused, so accepting the flag there would record a
	// consent for nothing. Refusing it is the honest answer, and it costs no
	// state (nothing has been planned or written at this point).
	if flags.allowPartial && listing.Kind != domain.KindPlugin {
		msg := fmt.Sprintf("--allow-partial applies to plugin installs only: %s is a %s, which LiteSPM installs whole or refuses", flags.listingID, listing.Kind)
		auditCLIInstall(ctx, db, flags.listingID, "", "deny", "refused", msg)
		fmt.Fprintf(os.Stderr, "Install error: %s\n", msg)
		fmt.Println(installUsage)
		os.Exit(2)
	}

	// Discovery-only rows are searchable metadata, not installable packages.
	if !catClient.IsListingInstallable(listing) {
		detail := "this listing is discovery-only metadata with no proven artifact"
		auditCLIInstall(ctx, db, flags.listingID, "", "deny", "refused", detail)
		printInstallFailure(os.Stderr, domain.ErrNotInstallable(listing.ID, detail))
		os.Exit(1)
	}

	// A skill's target set is resolved while planning and sealed in the plan, so
	// the copy can only land in a directory the approval named. `--agent` and
	// `--host` mean the same thing here ("this agent"), so both feed the request.
	var skillBinding *skillInstallBinding
	if listing.Kind == domain.KindSkill {
		skillBinding = &skillInstallBinding{
			Requested:   append(append([]string(nil), flags.agents...), flags.hosts...),
			AllDetected: flags.allDetected,
			Force:       flags.force,
		}
	}

	// The person typing this command is the authorization. It is still
	// recorded: a plan plus an approval with origin human-cli, consumed before
	// any write, and refunded if the install fails before its effect.
	var mcpBinding *mcpInstallBinding
	if listing.Kind == domain.KindMCP {
		runtime, runtimeErr := catClient.RuntimeForListing(listing.ID, versionOrLatest(flags.version))
		if runtimeErr != nil {
			// No launch line means no install: this is the same "cannot prove
			// what would be executed" refusal the plan stage makes, and it
			// happens before any approval exists.
			auditCLIInstall(ctx, db, flags.listingID, "", "deny", "refused", runtimeErr.Error())
			printInstallFailure(os.Stderr, domain.ErrArtifactUnavailable(flags.listingID, runtimeErr.Error()))
			os.Exit(1)
		}
		// --agent and --host both name a target host for these kinds.
		explicitHosts := append(append([]string(nil), flags.hosts...), flags.agents...)
		targetHosts := explicitHosts
		if len(targetHosts) == 0 {
			targetHosts = host.RegisteredBridgeHosts(ctx, flags.scope)
		}
		mcpBinding = &mcpInstallBinding{
			Hosts:    uniqueHostIDs(targetHosts),
			Runtime:  runtime,
			EnvNames: append([]string(nil), flags.envNames...),
			Force:    flags.force,
			// Only an explicit set is the user's own: it is never filtered for
			// capability (an incapable host fails by name), while the default
			// set is LiteSPM's choice and is filtered to the hosts that can
			// actually express this runtime's transport.
			ExplicitHosts: len(explicitHosts) > 0,
		}
	}
	if listing.Kind == domain.KindPlugin {
		// A plugin's target set is the same question an MCP install asks: which
		// hosts will be written. A plugin has no runtime to filter by (the
		// launch lines come out of its own manifest, inside the pinned tree),
		// so the set is the explicit --host set, or the registered bridge
		// hosts — and a host that cannot take the entry fails the whole
		// install rather than being dropped from it.
		explicitHosts := append(append([]string(nil), flags.hosts...), flags.agents...)
		targetHosts := explicitHosts
		if len(targetHosts) == 0 {
			targetHosts = host.RegisteredBridgeHosts(ctx, flags.scope)
		}
		mcpBinding = &mcpInstallBinding{
			Hosts:         uniqueHostIDs(targetHosts),
			EnvNames:      append([]string(nil), flags.envNames...),
			Force:         flags.force,
			ExplicitHosts: len(explicitHosts) > 0,
			AllowPartial:  flags.allowPartial,
		}
	}
	// A dry run stops here: the plan is built exactly as a real install would
	// build it (including the target gates and a plugin's sealed artifact), is
	// printed in the same shape the approval prompt uses, and is then thrown
	// away. Nothing is persisted, no approval is consumed, nothing is written.
	if flags.dryRun {
		plan, dropped, rpcErr := buildInstallPlan(ctx, catClient, listing.ID, flags.version, flags.scope, projectRoot, listing, mcpBinding, skillBinding)
		if rpcErr != nil {
			auditCLIInstall(ctx, db, flags.listingID, "", "deny", "refused", rpcErr.Message)
			fmt.Fprintf(os.Stderr, "Install failed: %s\n", rpcErr.Message)
			os.Exit(1)
		}
		fmt.Println("Dry run — nothing was recorded, approved or written.")
		if flags.allowPartial {
			fmt.Println("Note: --allow-partial acknowledges that this plugin may install only its portable components;")
			fmt.Println("      a plugin that declares no unprojected component installs the same either way.")
		}
		writeApprovalPrompt(os.Stdout, plan)
		for _, d := range dropped {
			fmt.Printf("Note: host %q would not be written: %s\n", d.HostID, d.Reason)
		}
		return
	}

	// In a terminal the plan is printed and confirmed before anything is
	// written. --yes answers in advance and a non-interactive run never asks:
	// there, typing the command is the approval, exactly as before.
	var confirm installConfirmFunc
	if installConfirmWanted(flags) {
		confirm = func(plan *domain.InstallPlan) (bool, error) {
			if terminalUIAvailable(os.Stdin, os.Stdout) {
				fmt.Fprintf(os.Stdout, "\n%s %s\n", uiStepStyle.Render("◆"), uiBold.Render("Review the install plan"))
			}
			writeApprovalPrompt(os.Stdout, plan)
			return confirmInstallPrompt(os.Stdin, os.Stdout)
		}
	}
	var grant *installGrant
	if listing.Kind == domain.KindSkill || listing.Kind == domain.KindMCP || listing.Kind == domain.KindPlugin {
		g, droppedHosts, gerr := authorizeHumanInstall(ctx, db, catClient, listing, flags.version, flags.scope, projectRoot, mcpBinding, skillBinding, confirm)
		if gerr != nil {
			if errors.Is(gerr, errInstallDeclined) {
				// Declining is a normal outcome, not a failed install: record
				// that the question was asked and answered, then stop cleanly.
				auditCLIInstall(ctx, db, flags.listingID, "", "deny", "refused", "declined at the confirmation prompt")
				fmt.Println("Nothing was written: the plan was not confirmed.")
				return
			}
			// The gate refused before any effect; it is still a refusal, and the
			// agent path audits this same point. No approval was consumed.
			auditCLIInstall(ctx, db, flags.listingID, "", "deny", "refused", gerr.Error())
			printInstallFailure(os.Stderr, gerr)
			os.Exit(1)
		}
		grant = g
		ctx = grant.context(ctx)
		// The plan sealed the hosts that WILL be written; say out loud which
		// registered hosts were dropped from the default set and why, so the
		// target set can never shrink silently.
		for _, d := range droppedHosts {
			fmt.Printf("Note: host %q will not be written: %s\n", d.HostID, d.Reason)
		}
	}
	// The approval the grant consumed, for the audit row. A path that never
	// reached a grant (a discovery-only listing, an unreadable runtime) has no
	// approval to name, and says so with "" rather than inventing one.
	approvalID := ""
	if grant != nil {
		approvalID = grant.ApprovalID
	}
	failInstall := func(err error) {
		if grant != nil {
			grant.refund(ctx, db)
		}
		// The CLI path is the primary install path, so it audits exactly like the
		// agent path: a refusal that lands no row is a refusal nobody can see.
		auditCLIInstall(ctx, db, flags.listingID, approvalID, "deny", "refused", err.Error())
		printInstallFailure(os.Stderr, err)
		os.Exit(1)
	}

	if listing.Kind == domain.KindSkill {
		home, _ := os.UserHomeDir()
		// The approved plan names the directories; execution writes only those.
		// Reading them from the plan (rather than detecting again) is what stops
		// an agent installed after planning from widening this install.
		agents, aerr := skillAgentsFromPlan(grant.Plan)
		if aerr != nil {
			failInstall(aerr)
		}
		for _, change := range grant.Plan.HostChanges {
			if change.Action == skillWriteAction && !terminalUIAvailable(os.Stdin, os.Stdout) {
				fmt.Printf("Skill target (sealed in the plan): %s\n", change.ConfigPath)
			}
		}
		outcome, err := runWithSpinner(ctx, os.Stdin, os.Stdout, "Installing "+listing.Name, func() (*skillInstallOutcome, error) {
			return installSkillFromListing(ctx, db, paths.DataRoot, projectRoot, home, listing, versionOrLatest(flags.version), flags.scope, agents, grant.Plan)
		})
		if err != nil {
			failInstall(err)
		}
		auditCLIInstall(ctx, db, flags.listingID, approvalID, "allow", "ok", "")
		printSkillInstall(outcome)
		return
	}

	if listing.Kind == domain.KindMCP {
		plannedBinding, err := mcpInstallBindingFromPlan(ctx, grant.Plan, listing, flags.scope)
		if err != nil {
			failInstall(err)
		}
		outcome, err := runWithSpinner(ctx, os.Stdin, os.Stdout, "Registering "+listing.Name, func() (*mcpInstallOutcome, error) {
			return installMCPFromListing(ctx, db, paths.DataRoot, listing, grant.Version, flags.scope, projectRoot,
				plannedBinding.Hosts, plannedBinding.Force, plannedBinding.Runtime, plannedBinding.EnvNames)
		})
		if err != nil {
			failInstall(err)
		}
		auditCLIInstall(ctx, db, flags.listingID, approvalID, "allow", "ok", "")
		printMCPInstall(outcome)
		return
	}

	if listing.Kind == domain.KindPlugin {
		// The sealed plan names the pinned artifact and the target hosts; the
		// entry names come out of the plugin's own manifest, which lives
		// inside the pinned tree, so the commit id is what binds them.
		plannedBinding, err := pluginInstallBindingFromPlan(ctx, grant.Plan, listing, flags.scope)
		if err != nil {
			failInstall(err)
		}
		outcome, err := runWithSpinner(ctx, os.Stdin, os.Stdout, "Fetching and installing "+listing.Name, func() (*pluginInstallOutcome, error) {
			return installPluginFromListing(ctx, db, paths.DataRoot, listing, grant.Version, flags.scope,
				projectRoot, plannedBinding)
		})
		if err != nil {
			failInstall(err)
		}
		auditCLIInstall(ctx, db, flags.listingID, approvalID, "allow", "ok", "")
		printPluginInstall(outcome)
		return
	}

	// Fail-closed invariant: InstallWired() (checked above) admits only skill
	// and mcp, and both branches returned. Reaching here means the two lists
	// disagree, and refusing with the artifact gap is the safe answer —
	// falling through would hand the install to machinery that cannot complete
	// it.
	unsupported := domain.ErrArtifactUnavailable(flags.listingID,
		fmt.Sprintf("kind %q is marked install-wired but no install path handles it; refusing rather than half-installing", listing.Kind))
	auditCLIInstall(ctx, db, flags.listingID, approvalID, "deny", "refused", unsupported.Error())
	printInstallFailure(os.Stderr, unsupported)
	os.Exit(1)
}

// installConfirmWanted reports whether this run should print the plan and ask.
// Only a real terminal asks, and only when the caller did not answer in
// advance: --dry-run stops at the preview, --yes is the scripted answer, and a
// piped run (CI, an agent harness) must never block on a question nobody can
// see.
func installConfirmWanted(flags installFlags) bool {
	if flags.yes || flags.dryRun {
		return false
	}
	return isTerminal(os.Stdin) && isTerminal(os.Stdout)
}

// confirmInstallPrompt asks the CLI install question in the wizard's [Y/n]
// dialect: Enter means yes, anything else means no, and an input that ends
// without an answer declines rather than guessing.
func confirmInstallPrompt(in io.Reader, out io.Writer) (bool, error) {
	if terminalUIAvailable(in, out) {
		fmt.Fprintln(out, "")
		return uiConfirm(in, out, "Install this plan?", "Nothing is written until you confirm.", "Install", "Cancel", true)
	}
	fmt.Fprint(out, "\nInstall this plan? [Y/n]: ")
	line, err := bufio.NewReader(in).ReadString('\n')
	answer := strings.ToLower(strings.TrimSpace(line))
	if err != nil && answer == "" {
		return false, nil
	}
	switch answer {
	case "", "y", "yes":
		return true, nil
	default:
		return false, nil
	}
}

// versionOrLatest mirrors the install engine's default: an empty requested
// version means "latest".
func versionOrLatest(v string) string {
	if strings.TrimSpace(v) == "" {
		return "latest"
	}
	return v
}

func runCatalogSync() {
	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: failed to resolve platform paths: %v\n", err)
		os.Exit(1)
	}

	cfg, _ := config.LoadCurrentConfig()
	regURL := registryURLOf(cfg)

	// The per-request client timeout covers a whole response body, so a 20 MB
	// shard shares the sync budget instead of the 30s used for a small search.
	var lastReport time.Time
	nonTTYProgress := func(done, total int64) {
		if total <= 0 || terminalUIAvailable(os.Stdin, os.Stdout) {
			return
		}
		if time.Since(lastReport) >= 3*time.Second || done == total {
			lastReport = time.Now()
			pct := float64(done) * 100 / float64(total)
			fmt.Printf("  • Downloading catalog shards: %.1f MB / %.1f MB (%.0f%%)\n", float64(done)/(1024*1024), float64(total)/(1024*1024), pct)
		}
	}
	catClient := catalog.NewClientWithTimeout(regURL, paths.DataRoot, catalogSyncTimeout(cfg), nil)
	if nonTTYProgress != nil {
		catClient.SetProgress(nonTTYProgress)
	}
	ctx, cancel := context.WithTimeout(context.Background(), catalogSyncTimeout(cfg))
	defer cancel()

	// On a terminal the ~40s download shows a spinner with the elapsed time
	// and ends in one ✓/✗ line. Anything else keeps the exact lines below.
	if terminalUIAvailable(os.Stdin, os.Stdout) {
		fmt.Printf("%s\n  %s\n", uiCompactHeader("catalog sync"), uiDim.Render(regURL))
		started := time.Now()
		res, err := runWithSpinner(ctx, os.Stdin, os.Stdout, "Downloading the capability catalog", func() (*catalog.SyncResult, error) {
			return catClient.Sync(ctx)
		})
		if err != nil {
			uiErr(os.Stderr, "Catalog synchronization failed: %v", err)
			uiHint(os.Stderr, "No catalog data was written; the existing local cache was left unchanged.")
			os.Exit(1)
		}
		uiOK(os.Stdout, "Catalog synchronized · %d capabilities · release %s · %s", res.ItemCount, res.ReleaseID, uiElapsed(time.Since(started)))
		uiHint(os.Stdout, "Next: litespm search <term>, or run litespm to browse.")
		return
	}
	fmt.Printf("Synchronizing catalog from %s...\n", regURL)

	res, err := catClient.Sync(ctx)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Catalog synchronization failed: %v\n", err)
		fmt.Fprintln(os.Stderr, "No catalog data was written; the existing local cache was left unchanged.")
		os.Exit(1)
	}

	fmt.Printf("✓ Catalog synchronization complete (Release %s, %d capabilities indexed).\n", res.ReleaseID, res.ItemCount)
}

// catalogBuildOptions are the inputs of buildCatalogRelease. The zero value
// beyond dataset/out/prev is the "release mode" default: derive a fresh
// release id, advance the sequence, stamp the current time.
type catalogBuildOptions struct {
	datasetPath string // dataset JSON to convert
	outDir      string // directory that receives the /v1 tree
	prevPath    string // released pointer that owns sequence/id authority
	releaseID   string // "" => derive (release mode)
	sequence    int    // <0  => derive (release mode)
	createdAt   string // RFC3339, "" => now or SOURCE_DATE_EPOCH
	materialize bool   // reproduce the released pointer's tree exactly
}

// buildCatalogRelease is the single path every /v1 release tree comes from:
// the release step (dataset changed), the deploy step (-materialize, rebuilding
// the already-released pointer's bytes), and tests all call it.
//
// Release mode (default) reads sequence authority from the released pointer at
// opts.prevPath and always advances past it: sequence = previous+1, and a
// same-day default id has its -NN suffix bumped so it never collides. Release
// ids are immutable (the CDN caches /v1/releases/* forever), so an explicitly
// reused id fails instead of silently republishing under a cached name.
//
// Materialize mode (-materialize) refuses to invent anything: it requires the
// released pointer and reproduces its id, sequence, and creation time, so the
// rebuilt tree is byte-identical to the release the pointer digests.
func buildCatalogRelease(opts catalogBuildOptions) (*catalogbuild.BuildOutput, string, error) {
	datasetRaw, err := os.ReadFile(opts.datasetPath)
	if err != nil {
		return nil, "", fmt.Errorf("read dataset %s: %w", opts.datasetPath, err)
	}
	rows, err := catalogbuild.ParseDataset(datasetRaw)
	if err != nil {
		return nil, "", err
	}

	prev, err := readCurrentPointer(opts.prevPath)
	if err != nil {
		return nil, "", err
	}

	releaseID := opts.releaseID
	sequence := opts.sequence
	createdAt, err := parseBuildCreatedAt(opts.createdAt)
	if err != nil {
		return nil, "", err
	}

	switch {
	case opts.materialize:
		if prev == nil {
			return nil, "", fmt.Errorf("no released pointer at %s to materialize", opts.prevPath)
		}
		if releaseID != "" && releaseID != prev.ReleaseID {
			return nil, "", fmt.Errorf("-release-id %q contradicts released pointer %q", releaseID, prev.ReleaseID)
		}
		if opts.sequence >= 1 && opts.sequence != prev.Sequence {
			return nil, "", fmt.Errorf("-sequence %d contradicts released pointer sequence %d", opts.sequence, prev.Sequence)
		}
		if opts.createdAt != "" && opts.createdAt != prev.CreatedAt {
			return nil, "", fmt.Errorf("-created-at %q contradicts released pointer createdAt %q", opts.createdAt, prev.CreatedAt)
		}
		releaseID = prev.ReleaseID
		sequence = prev.Sequence
		createdAt, err = time.Parse(time.RFC3339, prev.CreatedAt)
		if err != nil {
			return nil, "", fmt.Errorf("released pointer createdAt %q is not RFC3339: %w", prev.CreatedAt, err)
		}

	default:
		if releaseID == "" {
			base := fmt.Sprintf("rel-%s", createdAt.Format("2006-01-02"))
			releaseID = base + "-01"
			// Same-day rebuilds must not reuse an already-published id.
			if prev != nil && strings.HasPrefix(prev.ReleaseID, base+"-") {
				if n, err := strconv.Atoi(strings.TrimPrefix(prev.ReleaseID, base+"-")); err == nil {
					releaseID = fmt.Sprintf("%s-%02d", base, n+1)
				}
			}
		}
		if sequence < 1 { // 0 (the zero value) and negatives mean "derive"
			sequence = 1
			if prev != nil {
				sequence = prev.Sequence + 1
			}
		}
		if prev != nil {
			if sequence <= prev.Sequence {
				return nil, "", fmt.Errorf("-sequence %d does not advance past released sequence %d (%s): catalog sequences must increase",
					sequence, prev.Sequence, opts.prevPath)
			}
			if releaseID == prev.ReleaseID {
				return nil, "", fmt.Errorf("release id %q is already published at sequence %d (%s): release ids are immutable because CDNs cache /v1/releases/* forever; omit -release-id to derive a fresh one",
					releaseID, prev.Sequence, opts.prevPath)
			}
		}
	}

	if err := domain.ValidateReleaseID(releaseID); err != nil {
		return nil, "", err
	}

	// Release time is pinned to second precision. The pointer stores
	// createdAt as RFC3339 seconds, and the same timestamp is embedded in
	// every listing's provenance and version record — if the embedded value
	// carried nanoseconds, materializing from the pointer could never
	// reproduce the released bytes, and the deployed tree would fail the
	// pointer digest it claims to satisfy.
	createdAt = createdAt.UTC().Truncate(time.Second)

	snapshotID := catalogbuild.DatasetSnapshotID(datasetRaw)
	listings, versions, err := catalogbuild.ConvertDataset(rows, releaseID, snapshotID, createdAt)
	if err != nil {
		return nil, "", err
	}

	output, err := catalogbuild.CompileRelease(releaseID, sequence, []string{snapshotID}, listings, versions, createdAt)
	if err != nil {
		return nil, "", err
	}
	if opts.materialize && output.ManifestDigest != prev.ManifestDigest {
		return nil, "", fmt.Errorf("materialized manifest digest %s does not match released pointer digest %s; refusing to reuse immutable release %q",
			output.ManifestDigest, prev.ManifestDigest, prev.ReleaseID)
	}
	if err := output.WriteToDirectory(opts.outDir); err != nil {
		return nil, "", fmt.Errorf("write release tree to %s: %w", opts.outDir, err)
	}
	return output, snapshotID, nil
}

// readCurrentPointer loads a release pointer, treating a missing file as
// "no previous release" but a corrupt one as an error: sequence authority
// must never be guessed.
func readCurrentPointer(path string) (*catalogbuild.CurrentPointer, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, fmt.Errorf("read previous pointer %s: %w", path, err)
	}
	var pointer catalogbuild.CurrentPointer
	if err := json.Unmarshal(data, &pointer); err != nil {
		return nil, fmt.Errorf("parse previous pointer %s: %w", path, err)
	}
	return &pointer, nil
}

// parseBuildCreatedAt resolves the release timestamp: an explicit RFC3339
// value, else SOURCE_DATE_EPOCH (reproducible builds), else the current time.
func parseBuildCreatedAt(explicit string) (time.Time, error) {
	if explicit != "" {
		parsed, err := time.Parse(time.RFC3339, explicit)
		if err != nil {
			return time.Time{}, fmt.Errorf("-created-at must be RFC3339: %w", err)
		}
		return parsed, nil
	}
	if epoch := os.Getenv("SOURCE_DATE_EPOCH"); epoch != "" {
		n, err := strconv.ParseInt(epoch, 10, 64)
		if err != nil {
			return time.Time{}, fmt.Errorf("SOURCE_DATE_EPOCH must be unix seconds: %w", err)
		}
		return time.Unix(n, 0).UTC(), nil
	}
	return time.Now(), nil
}

// syncReleaseStats merges the release identity (releaseId, sequence,
// manifestDigest, createdAt, counts) into the site's build-time stats bundle
// when, and only when, this build is the one that updates the authority
// pointer — i.e. prevPath lives under outDir. Deploy materializations and test
// builds write their tree elsewhere and leave the bundle alone.
//
// The bundle is read-modify-write: dataset stats (per-kind counts,
// hostCompatibility, datasetDigest) belong to scripts/build_full_catalog.py
// and are preserved, exactly as the builder's identity keys are preserved when
// that script runs. A missing bundle is skipped rather than created, because a
// bundle without dataset stats would render the site's counts as zero.
func syncReleaseStats(prevPath, outDir string, output *catalogbuild.BuildOutput) error {
	if filepath.Clean(filepath.Dir(filepath.Dir(prevPath))) != filepath.Clean(outDir) {
		return nil
	}
	statsPath := filepath.Join(filepath.Dir(filepath.Clean(outDir)), "data", "release.json")
	data, err := os.ReadFile(statsPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return fmt.Errorf("read release stats %s: %w", statsPath, err)
	}
	stats := map[string]json.RawMessage{}
	if err := json.Unmarshal(data, &stats); err != nil {
		return fmt.Errorf("parse release stats %s: %w", statsPath, err)
	}
	for key, value := range map[string]any{
		"releaseId":         output.Manifest.ReleaseID,
		"sequence":          output.Current.Sequence,
		"manifestDigest":    output.ManifestDigest,
		"createdAt":         output.Manifest.CreatedAt,
		"itemCount":         output.Manifest.ItemCount,
		"totalCapabilities": output.Manifest.ItemCount,
	} {
		encoded, err := json.Marshal(value)
		if err != nil {
			return fmt.Errorf("encode release stats %s: %w", key, err)
		}
		stats[key] = encoded
	}
	encoded, err := json.MarshalIndent(stats, "", "  ")
	if err != nil {
		return fmt.Errorf("encode release stats: %w", err)
	}
	if err := os.WriteFile(statsPath, append(encoded, '\n'), 0644); err != nil {
		return fmt.Errorf("write release stats %s: %w", statsPath, err)
	}
	return nil
}

// runCatalogBuild implements `litespm catalog build`: convert the dataset into
// the static /v1 release tree (manifest + listings + versions + current.json).
func runCatalogBuild(args []string) {
	fs := flag.NewFlagSet("litespm catalog build", flag.ExitOnError)
	dataset := fs.String("dataset", "web/data/catalog.json", "path to the catalog dataset JSON")
	outDir := fs.String("out", "web/public", "directory to write the /v1 release tree into")
	prevPath := fs.String("prev", "web/public/v1/current.json", "released pointer that owns sequence/id authority")
	releaseID := fs.String("release-id", "", "release id (default: rel-<date>-NN derived from build time, NN bumped past the released pointer)")
	sequence := fs.Int("sequence", -1, "release sequence (default: released sequence plus one; must increase)")
	created := fs.String("created-at", "", "RFC3339 creation time (default: SOURCE_DATE_EPOCH if set, else now)")
	materialize := fs.Bool("materialize", false, "reproduce the released pointer's tree byte-for-byte instead of cutting a new release")
	verifyDir := fs.String("verify", "", "verify an already-written tree in this directory against its own pointer, then exit (used by packaging)")
	_ = fs.Parse(args)

	// --verify is the packaging gate: the CDN caches /v1/releases/* immutably,
	// so a tree that disagrees with its pointer must fail the deploy, not ship.
	if *verifyDir != "" {
		pointer, manifest, err := catalogbuild.VerifyMaterializedTree(*verifyDir)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Catalog tree verification failed: %v\n", err)
			os.Exit(1)
		}
		fmt.Printf("✓ Catalog tree verified against its pointer\n")
		fmt.Printf("  Release:  %s (sequence %d, %d items)\n", manifest.ReleaseID, pointer.Sequence, manifest.ItemCount)
		fmt.Printf("  Manifest: %s\n", pointer.ManifestDigest)
		fmt.Printf("  Files:    %d verified byte-for-byte\n", len(manifest.Files))
		return
	}

	output, snapshotID, err := buildCatalogRelease(catalogBuildOptions{
		datasetPath: *dataset,
		outDir:      *outDir,
		prevPath:    *prevPath,
		releaseID:   *releaseID,
		sequence:    *sequence,
		createdAt:   *created,
		materialize: *materialize,
	})
	if err != nil {
		fmt.Fprintf(os.Stderr, "Catalog build failed: %v\n", err)
		os.Exit(1)
	}
	if err := syncReleaseStats(*prevPath, *outDir, output); err != nil {
		fmt.Fprintf(os.Stderr, "Catalog build failed: %v\n", err)
		os.Exit(1)
	}

	manifest := output.Manifest
	fmt.Printf("✓ Catalog release built\n")
	fmt.Printf("  Release:  %s (sequence %d, %d items)\n", manifest.ReleaseID, output.Current.Sequence, manifest.ItemCount)
	fmt.Printf("  Snapshot: %s\n", snapshotID)
	fmt.Printf("  Manifest: %s\n", output.ManifestDigest)
	fmt.Printf("  Pointer:  %s\n", filepath.Join(*outDir, "v1", "current.json"))
	fmt.Printf("  Tree:     %s\n", filepath.Join(*outDir, "v1", "releases", manifest.ReleaseID))
}

// ARCH/20 §2 CLI exit-code contract. Only the doctor-producible codes are
// defined here; the table also reserves 2 (USAGE_ERROR) and 1 (INTERNAL_FAILURE)
// for other command paths.
const (
	exitCatalogError   = 10
	exitResolveError   = 20
	exitApprovalDenied = 30
	exitInstallError   = 40
	exitProviderError  = 50
	exitHostError      = 60
	exitStateError     = 70
)

// doctorCategoryExitCode maps a failing check's category to the documented
// ARCH/20 §2 exit code. An uncategorized failure falls back to STATE_ERROR so
// older check producers keep the historical "a doctor FAIL is a recovery
// condition" behavior.
func doctorCategoryExitCode(category doctor.Category) int {
	switch category {
	case doctor.CategoryCatalog:
		return exitCatalogError
	case doctor.CategoryResolve:
		return exitResolveError
	case doctor.CategoryApproval:
		return exitApprovalDenied
	case doctor.CategoryInstall:
		return exitInstallError
	case doctor.CategoryProvider:
		return exitProviderError
	case doctor.CategoryHost:
		return exitHostError
	case doctor.CategoryState:
		return exitStateError
	default:
		return exitStateError
	}
}

// doctorExitCode maps a diagnostic report to the process exit code. Each FAIL
// returns its category's documented code; when several categories fail, the
// highest (most severe) code wins. Warnings alone never fail the command. A
// report with a nonzero FailCount but no inspectable failing check still exits
// STATE_ERROR rather than 0.
func doctorExitCode(report *doctor.DoctorReport) int {
	if report == nil {
		return 0
	}
	worst := 0
	for _, c := range report.Checks {
		if c.Status != doctor.StatusFail {
			continue
		}
		if code := doctorCategoryExitCode(c.Category); code > worst {
			worst = code
		}
	}
	if worst == 0 && report.FailCount > 0 {
		return exitStateError
	}
	return worst
}

// doctorDuration renders a duration in the unit that says something: a
// sub-second check is milliseconds, a slow one is seconds, and a very slow
// one is minutes. Rounding everything to milliseconds would print "0 ms"
// for a check that took 400 microseconds, which reads as "it did nothing".
func doctorDuration(ms int64) string {
	switch {
	case ms < 1000:
		return fmt.Sprintf("%d ms", ms)
	case ms < 60000:
		return fmt.Sprintf("%.1f s", float64(ms)/1000)
	default:
		return fmt.Sprintf("%.1f min", float64(ms)/60000)
	}
}

func runDoctor(args []string) int {
	if hasFlag(args, "--help") || hasFlag(args, "-h") {
		return helpTo(os.Stdout, os.Stderr, []string{"doctor"})
	}
	repairMode := false
	yesMode := false
	for _, a := range args {
		switch a {
		case "--repair", "-r", "--fix":
			repairMode = true
		case "--yes", "-y":
			yesMode = true
		default:
			fmt.Fprintf(os.Stderr, "Error: unknown argument %q\nUsage: litespm doctor [--repair|--fix] [--yes]\n", a)
			return 2
		}
	}

	ctx := context.Background()
	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: path resolution failed: %v\n", err)
		os.Exit(1)
	}

	var db *state.DB
	if pdb, err := state.Open(paths.StateDBPath()); err == nil {
		db = pdb
		defer db.Close()
	}

	// The doctor must keep diagnosing even when the credential vault cannot be
	// opened (that is one of the conditions it has to report), so a failure here
	// is announced loudly and injected as a FAIL check instead of being
	// discarded: `secretStore, _ :=` used to hide it completely.
	secretStore, storeErr := secrets.OpenSecretStore()
	if storeErr != nil {
		fmt.Fprintf(os.Stderr, "WARNING: [%s] secure credential vault unavailable: %v\n",
			domain.CodeAuthVaultUnavailable, storeErr)
	} else if secretStore != nil {
		defer secretStore.Close()
	}
	eng := doctor.NewEngine(paths, db, secretStore)
	report := eng.RunChecks(ctx)
	if storeErr != nil {
		report.Checks = append(report.Checks, doctor.CheckResult{
			ID:             "check_secrets_open",
			Name:           "Secret Vault Availability",
			Status:         doctor.StatusFail,
			Category:       doctor.CategoryProvider,
			Message:        fmt.Sprintf("the secure credential vault could not be opened: %v", storeErr),
			Recommendation: "Provide a functional OS credential vault; LiteSPM refuses to store credentials in plaintext (ARCH/19).",
		})
		// Re-aggregate so the printed summary matches the checks actually listed.
		report.PassedCount, report.WarnCount, report.FailCount = 0, 0, 0
		report.OverallStatus = doctor.StatusPass
		for _, c := range report.Checks {
			switch c.Status {
			case doctor.StatusPass:
				report.PassedCount++
			case doctor.StatusWarn:
				report.WarnCount++
			case doctor.StatusFail:
				report.FailCount++
			}
		}
		if report.FailCount > 0 {
			report.OverallStatus = doctor.StatusFail
		} else if report.WarnCount > 0 {
			report.OverallStatus = doctor.StatusWarn
		}
	}

	if terminalUIAvailable(os.Stdin, os.Stdout) {
		printDoctorReportTTY(os.Stdout, report)
	} else {
		fmt.Println("\nLiteSPM Diagnostic Health Report")
		fmt.Println(strings.Repeat("=", 60))
		for _, c := range report.Checks {
			var statusIcon string
			switch c.Status {
			case doctor.StatusPass:
				statusIcon = "✓ [PASS]"
			case doctor.StatusWarn:
				statusIcon = "⚠ [WARN]"
			case doctor.StatusFail:
				statusIcon = "✗ [FAIL]"
			}
			fmt.Printf("%-9s %-32s: %s\n", statusIcon, c.Name, c.Message)
			// The time each check took, in the same line: a check that took four
			// seconds is a different finding from one that took four milliseconds,
			// and the operator can only act on the slow one.
			if c.DurationMs > 0 {
				fmt.Printf("          \u00b7 %s\n", doctorDuration(c.DurationMs))
			}
			if c.Recommendation != "" {
				fmt.Printf("          ➜ Recommendation: %s\n", c.Recommendation)
			}
		}
		fmt.Println(strings.Repeat("-", 60))
		fmt.Printf("Summary: %d Passed, %d Warnings, %d Failures (Overall: %s) in %s\n",
			report.PassedCount, report.WarnCount, report.FailCount, strings.ToUpper(string(report.OverallStatus)), doctorDuration(report.DurationMs))
	}

	if repairMode {
		plan := doctor.BuildRepairPlan(report, paths)
		if len(plan.Actions) == 0 {
			fmt.Println("\nNo automated repair actions necessary.")
			return doctorExitCode(report)
		}
		fmt.Println("\nProposed Automated Repair Plan:")
		for i, act := range plan.Actions {
			fmt.Printf("  %d. [%s] %s\n", i+1, act.ActionKind, act.Description)
		}

		if !yesMode {
			var response string
			if terminalUIAvailable(os.Stdin, os.Stdout) {
				fmt.Println()
				if ok, _ := uiConfirm(os.Stdin, os.Stdout, "Apply these repair actions?", "Each action is listed above. Nothing changes until you confirm.", "Apply", "Cancel", false); ok {
					response = "y"
				}
			} else {
				fmt.Print("\nApply these repair actions? [y/N]: ")
				fmt.Scanln(&response)
			}
			response = strings.TrimSpace(strings.ToLower(response))
			if response != "y" && response != "yes" {
				fmt.Println("Repair aborted by user.")
				// The report was computed before repair; failures still stand.
				return doctorExitCode(report)
			}
		}

		fmt.Println("\nExecuting Automated Repair Plan...")
		// The exit code reflects the PRE-repair diagnosis: doctor does not
		// re-run its checks after repair, so a run that found failures still
		// reports them even if every action applied. Re-run `litespm doctor`
		// to confirm a clean state. A failed action or a failed repair plan is
		// a recovery condition and forces STATE_ERROR regardless of the
		// pre-repair category.
		code := doctorExitCode(report)
		if err := doctor.ApplyRepairPlan(ctx, plan, paths, db); err != nil {
			fmt.Fprintf(os.Stderr, "Repair error: %v\n", err)
			code = exitStateError
		}
		for _, act := range plan.Actions {
			if act.Applied {
				fmt.Printf("✓ Applied: %s\n", act.Description)
			} else if act.Error != "" {
				fmt.Printf("✗ Failed:  %s (%s)\n", act.Description, act.Error)
				code = exitStateError
			}
		}
		fmt.Println("Repair cycle completed.")
		return code
	} else if report.FailCount > 0 || report.WarnCount > 0 {
		fmt.Println("\nTip: Run 'litespm doctor --repair' (or 'litespm doctor --fix') to preview and apply automated corrective actions.")
	}
	return doctorExitCode(report)
}

func runDaemonServe() {
	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: failed to resolve platform paths: %v\n", err)
		os.Exit(1)
	}

	if err := paths.EnsureDirectories(); err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: failed to create directories: %v\n", err)
		os.Exit(1)
	}

	// ARCH/19: without a functional credential vault LiteSPM halts rather than
	// storing credentials anywhere unprotected.
	secretStore, err := secrets.OpenSecretStore()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: [%s] %v\n", domain.CodeAuthVaultUnavailable, err)
		os.Exit(1)
	}
	defer secretStore.Close()

	cfg, _ := config.LoadCurrentConfig()
	lockFile, err := acquireLock(paths.DaemonLockPath())
	if err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: unable to acquire daemon single-instance lock: %v\n", err)
		os.Exit(1)
	}
	defer releaseLock(lockFile)

	db, err := state.Open(paths.StateDBPath())
	if err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: failed to open SQLite database at %s: %v\n", paths.StateDBPath(), err)
		os.Exit(1)
	}
	defer db.Close()

	installEngine, err := install.NewEngine(db, paths.CASPath(), paths.StagingPath())
	if err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: failed to create install engine: %v\n", err)
		os.Exit(1)
	}

	// Crash recovery runs BEFORE the IPC listener is bound: an interrupted
	// install is resolved (committed or rolled back) before any client can ask
	// the daemon about state it has not yet reconciled. A journal failure here
	// halts startup instead of serving unreconciled state.
	if _, err := runStartupRecovery(context.Background(), db, paths.StagingPath(), paths.DataRoot, func(digest string) string {
		p, pathErr := installEngine.TreePath(digest)
		if pathErr != nil {
			return ""
		}
		return p
	}); err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: startup recovery failed: %v\n", err)
		os.Exit(1)
	}

	regURL := registryURLOf(cfg)
	catClient := catalog.NewClientWithTimeout(regURL, paths.DataRoot, catalogTimeoutOf(cfg), nil)

	// Provider lifecycle: construct the supervisor, start what the state
	// database says should autostart, and stop everything on shutdown.
	supervisor := provider.NewSupervisor()
	configured, cfgErr := loadConfiguredProviders(context.Background(), db)
	if cfgErr != nil {
		fmt.Fprintf(os.Stderr, "Fatal: failed to read provider configuration: %v\n", cfgErr)
		os.Exit(1)
	}
	for _, rep := range provider.StartConfigured(context.Background(), supervisor, configured) {
		fmt.Printf("[daemon] provider %s: %s — %s\n", rep.ProviderID, rep.Action, rep.Detail)
	}
	defer supervisor.StopAll(context.Background())

	endpoint := paths.IPCEndpoint()
	listener, err := ipc.ListenIPC(endpoint)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: failed to bind IPC listener on %s: %v\n", endpoint, err)
		os.Exit(1)
	}
	defer listener.Close()

	fmt.Printf("[daemon] LiteSPM Daemon v%s listening on %s (PID %d)\n", Version, endpoint, os.Getpid())

	server := ipc.NewServer(Version, ProtocolVersion)

	// Register Core Handlers. A policy tier that cannot be loaded (a
	// present-but-unreadable deny-rules file) halts the daemon rather than
	// letting it serve installs with an empty blacklist.
	if err := registerCoreHandlers(server, db, catClient, installEngine, paths, secretStore, supervisor, policyDefaultsFrom(cfg)); err != nil {
		fmt.Fprintf(os.Stderr, "Fatal: %v\n", err)
		os.Exit(1)
	}

	// Signal handling for graceful shutdown
	sigChan := make(chan os.Signal, 1)
	signal.Notify(sigChan, os.Interrupt, syscall.SIGTERM)

	serverErr := make(chan error, 1)
	go func() {
		serverErr <- server.Serve(listener)
	}()

	select {
	case sig := <-sigChan:
		fmt.Printf("\n[daemon] Received signal %v, shutting down gracefully...\n", sig)
		_ = server.Stop()
		_ = listener.Close()
	case err := <-serverErr:
		if err != nil {
			fmt.Fprintf(os.Stderr, "Daemon listener error: %v\n", err)
		}
	}

	fmt.Println("[daemon] Shutdown complete.")
}

// installsForProjectRoot unions the install scopes the IPC read surface can
// see: the caller's user-scope installs always, plus the project-scope installs
// of the workspace named by projectRoot when that root is usable.
//
// The project root is a SELECTION key, not an authorization boundary: the IPC
// peer is already authenticated as the same uid and these handlers only select
// database rows — they never read the filesystem at the supplied path. A root
// that is empty or not absolute selects no workspace and is not an error: the
// caller simply sees user scope, which is what every caller saw before.
//
// Order is deterministic and is the precedence rule for the single-skill
// lookups (skills.load_body, skills.read_resource): user rows first, then
// project rows, so a user-scope install wins a name collision.
func installsForProjectRoot(ctx context.Context, db *state.DB, projectRoot string) ([]*domain.InstallRecord, error) {
	installs, err := db.ListInstalls(ctx, domain.ScopeUser, "")
	if err != nil {
		return nil, err
	}
	workspaceID := domain.WorkspaceIDForProjectRoot(projectRoot)
	if workspaceID == "" {
		return installs, nil
	}
	project, err := db.ListInstalls(ctx, domain.ScopeProject, workspaceID)
	if err != nil {
		return nil, err
	}
	return append(installs, project...), nil
}

func registerCoreHandlers(server *ipc.Server, db *state.DB, catClient *catalog.Client, installEngine *install.Engine, paths *config.PlatformPaths, secretStore secrets.SecretStore, supervisor *provider.Supervisor, policyDefaults policy.Defaults) error {
	// The engine the install paths share must carry the user's real deny tier,
	// exactly like newPolicyEngine does for the skills/MCP paths. Building it
	// with nil rules (the previous wiring) let the archive/package install path
	// run with an empty blacklist, so `policy-deny.json` was silently ignored
	// there. A deny-rules file that exists but cannot be read fails closed.
	policyEngine, policyErr := newPolicyEngine(db, paths.DataRoot, policyDefaults)
	if policyErr != nil {
		return fmt.Errorf("load policy deny rules: %w", policyErr)
	}
	installEngine.SetPolicy(policyEngine)

	// ARCH/34 §3/§6: the invocation registry and the engine around it. The
	// store is durable — one receipt chain per provider instance — and the
	// engine owns the deadline, the per-provider concurrency limit, the
	// queue backpressure, the cancellation path and the redaction of every
	// result. There is exactly one registry in the tree: this one.
	receiptStore, receiptErr := receipts.Open(paths.ReceiptsPath())
	if receiptErr != nil {
		return fmt.Errorf("open the receipt store: %w", receiptErr)
	}
	engine := invocation.NewEngine(invocation.Options{
		Store: receiptStore,
		Invoker: func(ctx context.Context, capabilityID string, arguments json.RawMessage) (invocation.Output, error) {
			// The policy gate (ARCH/15) stays exactly where it was: with the
			// engine attached, an ungranted invocation is refused as "ask"
			// (a grant is required) instead of the old "no policy engine
			// configured" blanket deny, and a granted one passes through
			// Tier 3 with schema-drift re-verification. The engine is the
			// wrapper around the call, never a way around discover.WithPolicy.
			//
			// The vault is handed over so a `secret:<ns>/<key>` reference in a
			// provider's recorded environment is resolved AT LAUNCH, into the
			// child process's environment only. The reference is what a row
			// may hold; the value never leaves this process (ARCH/19 §3).
			result, err := discover.Invoke(ctx, db, capabilityID, arguments,
				discover.WithPolicy(policyEngine),
				discover.WithSecretStore(secretStore))
			if err != nil {
				// The audit row is written with a context that outlives the
				// call: a cancelled invocation must still leave a row, or
				// the attempt nobody can see is the attempt nobody can
				// audit.
				recordAudit(context.WithoutCancel(ctx), db, "agent", "capability.invoke", capabilityID,
					"deny", "", "", "refused", err.Error())
				return invocation.Output{}, err
			}
			recordAudit(context.WithoutCancel(ctx), db, "agent", "capability.invoke", capabilityID,
				"allow", "", "", "ok", "")
			return invocation.Output{Text: result.Output, IsError: result.IsError}, nil
		},
	})

	// 1. tools.list returns installed capabilities & external detected tools.
	// Truthfulness: LiteSPM does not health-check or verify installed
	// capabilities at runtime, so Verified stays false and Status/Transport are
	// omitted (unknown) unless derivable from real data. Kind is parsed from
	// the canonical listing ID; external entries carry the kind detected in the
	// host's own config file.
	//
	// Scope: the two install scopes are unioned. The caller's user-scope
	// installs are always visible; when it names a usable project root, that
	// project's installs are added and every item reports which scope it came
	// from. A caller that names no root (or names one that is not a usable
	// absolute path) sees user scope only — never an error, and never a
	// fabricated project.
	server.RegisterHandler("tools.list", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			ProjectRoot string `json:"projectRoot,omitempty"`
		}
		if len(params) > 0 {
			if err := json.Unmarshal(params, &req); err != nil {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params"}
			}
		}

		installs, err := installsForProjectRoot(ctx, db, req.ProjectRoot)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
		}

		var items []bridge.CapabilityItem
		for _, inst := range installs {
			// Skills are emitted from skillSourcesForBridge below, which
			// resolves the ledger path as well as the CAS/install path. Emitting
			// the raw install row here would duplicate the item and hide a
			// ledger-only skill behind an unreadable tree_digest.
			if installIsSkill(inst) {
				continue
			}
			item := bridge.CapabilityItem{
				ID:      inst.ListingID,
				Name:    inst.ListingID,
				Summary: fmt.Sprintf("Installed capability (v%s)", inst.Version),
				Scope:   string(inst.Scope),
			}
			if lid, err := domain.ParseListingID(inst.ListingID); err == nil {
				item.Kind = string(lid.Kind())
			}
			items = append(items, item)
		}

		skillSources, err := skillSourcesForBridge(ctx, db, installEngine, paths.DataRoot, req.ProjectRoot)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
		}
		for _, src := range skillSources {
			items = append(items, bridge.CapabilityItem{
				ID:       src.ID,
				Name:     src.Name,
				Kind:     "skill",
				Summary:  fmt.Sprintf("Skill installed in %s", src.Dir),
				Scope:    string(src.Scope),
				Triggers: src.Pkg.Triggers,
			})
		}

		// Detect external tools
		for _, ad := range host.ListAdapters() {
			if extComps, err := ad.DetectPreExistingComponents(ctx); err == nil {
				for _, ec := range extComps {
					items = append(items, bridge.CapabilityItem{
						ID:         "external:" + ad.Descriptor().HostID + ":" + ec.Name,
						Name:       ec.Name,
						Kind:       ec.Kind,
						Summary:    fmt.Sprintf("Pre-existing host tool from %s", ec.SourcePath),
						IsExternal: true,
					})
				}
			}
		}

		return map[string]any{
			"installs": items,
			"count":    len(items),
		}, nil
	})

	// 2. catalog.search performs live search over catalog index. The `kinds`
	// parameter is honored with a local client-side filter over the results.
	server.RegisterHandler("catalog.search", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			Query    string   `json:"query"`
			Kinds    []string `json:"kinds,omitempty"`
			Category string   `json:"category,omitempty"`
			Limit    int      `json:"limit,omitempty"`
		}
		if len(params) > 0 {
			if err := json.Unmarshal(params, &req); err != nil {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params"}
			}
		}

		limit := req.Limit
		if limit <= 0 {
			limit = 20
		}

		kinds := make(map[string]struct{}, len(req.Kinds))
		for _, k := range req.Kinds {
			kinds[strings.ToLower(strings.TrimSpace(k))] = struct{}{}
		}

		// When filtering by kind, over-fetch so `limit` applies after the
		// filter rather than truncating before it.
		searchLimit := limit
		if len(kinds) > 0 {
			searchLimit = 1 << 30
		}
		// If the local catalog index is empty, attempt an on-demand sync
		// to access the live catalog.
		if catClient.Count() == 0 {
			_, _ = catClient.Sync(ctx)
		}

		results := catClient.Search(req.Query, catalog.SearchOptions{
			Category: req.Category,
			Limit:    searchLimit,
		})

		if len(kinds) > 0 {
			filtered := make([]*catalog.SearchResult, 0, len(results))
			for _, r := range results {
				if _, ok := kinds[strings.ToLower(string(r.Listing.Kind))]; ok {
					filtered = append(filtered, r)
				}
			}
			results = filtered
		}
		if len(results) > limit {
			results = results[:limit]
		}

		return map[string]any{
			"count":   len(results),
			"results": results,
		}, nil
	})

	// 3. catalog.get_item retrieves full listing metadata by exact ID lookup
	server.RegisterHandler("catalog.get_item", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			ID      string `json:"id"`
			Version string `json:"version,omitempty"`
		}
		if err := json.Unmarshal(params, &req); err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params"}
		}

		listing, err := catClient.GetListing(req.ID)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: fmt.Sprintf("listing %s not found", req.ID)}
		}
		return listing, nil
	})

	// 4. resolver.prepare_plan performs real dependency resolution over the
	// local catalog index, builds an InstallPlan, seals it with a planHash and
	// persists it so install.execute can re-verify exactly this document.
	server.RegisterHandler("resolver.prepare_plan", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			ID          string `json:"id"`
			Version     string `json:"version,omitempty"`
			Scope       string `json:"scope,omitempty"`
			ProjectRoot string `json:"projectRoot,omitempty"`
			// AllowPartial acknowledges a plugin installing only its portable
			// components. It is sealed into the plan, so the human approving
			// that plan approves the acknowledgement too; a plugin install
			// that would skip declared components is refused without it.
			AllowPartial bool `json:"allowPartial,omitempty"`
		}
		if err := json.Unmarshal(params, &req); err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params"}
		}
		if strings.TrimSpace(req.ID) == "" {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params: id is required"}
		}
		scope := domain.InstallScope(req.Scope)
		if scope == "" {
			scope = domain.ScopeUser
		}
		if scope != domain.ScopeUser && scope != domain.ScopeProject {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams,
				Message: fmt.Sprintf("invalid scope %q: must be %q or %q", req.Scope, domain.ScopeUser, domain.ScopeProject)}
		}

		// The workspace of a project install is named, never defaulted: the
		// daemon's working directory is not the agent's project, and silently
		// planning against it would bind the install to the wrong workspace.
		// So a project-scope request without a usable projectRoot is refused
		// with the fix, and the CLI's --workspace (or the CWD) is the path that
		// does supply one.
		//
		// Decision: a projectRoot sent with scope=user is refused rather than
		// ignored. It is a contradiction — the caller named a workspace for an
		// install that has none — and dropping the argument would silently
		// produce a user-scope plan the caller did not ask for.
		projectRoot := strings.TrimSpace(req.ProjectRoot)
		switch {
		case scope == domain.ScopeProject && projectRoot == "":
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams,
				Message: "a project install must name its project: pass projectRoot, or install from the CLI with --workspace"}
		case scope == domain.ScopeProject:
			abs, perr := resolveProjectDir(projectRoot)
			if perr != nil {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams,
					Message: fmt.Sprintf("projectRoot %q does not resolve to a directory: %v", req.ProjectRoot, perr)}
			}
			projectRoot = abs
		case projectRoot != "":
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams,
				Message: "projectRoot is only meaningful for scope=project: a user-scope plan has no workspace"}
		}

		listing, err := catClient.GetListing(req.ID)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams,
				Message: fmt.Sprintf("listing %s not found in the local catalog index: %v", req.ID, err)}
		}

		// Kind gate: a plan is a promise that the install can be executed. A
		// kind with no wired install path gets no sealed plan and no approval
		// prompt — a plan for an install that cannot be performed is a claim
		// this system cannot honour.
		if refusal := installKindRefusal(listing); refusal != nil {
			return nil, installRPCError(refusal)
		}

		// The bridge/agent path names no targets: buildInstallPlan resolves the
		// defaults and seals them, so the human approves a concrete set.
		var mcpBinding *mcpInstallBinding
		if req.AllowPartial {
			if listing.Kind != domain.KindPlugin {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams,
					Message: fmt.Sprintf("allowPartial applies to plugin installs only: %s is a %s, which LiteSPM installs whole or refuses", req.ID, listing.Kind)}
			}
			mcpBinding = &mcpInstallBinding{AllowPartial: true}
		}
		plan, droppedHosts, rpcErr := buildInstallPlan(ctx, catClient, req.ID, req.Version, scope, projectRoot, listing, mcpBinding, nil)
		if rpcErr != nil {
			return nil, rpcErr
		}

		if err := db.SavePlan(ctx, plan); err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError,
				Message: fmt.Sprintf("failed to persist plan %s: %v", plan.PlanID, err)}
		}
		return preparePlanResult{InstallPlan: plan, DroppedHosts: droppedHosts}, nil
	})

	// 5. install.execute installs a package. A planId (the shape the bridge
	// shim sends) binds the run to a persisted, hash-verified plan; bare
	// listing/version parameters still work. Every failure maps to a real RPC
	// error — there is no success path that skips verification.
	server.RegisterHandler("install.execute", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			ListingID     string `json:"listingId,omitempty"`
			Version       string `json:"version,omitempty"`
			Scope         string `json:"scope,omitempty"`
			ApprovalID    string `json:"approvalId,omitempty"`
			PlanID        string `json:"planId,omitempty"`
			ApprovalToken string `json:"approvalToken,omitempty"`
		}
		if err := json.Unmarshal(params, &req); err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid install parameters"}
		}

		approvalID := req.ApprovalID
		if approvalID == "" {
			approvalID = req.ApprovalToken
		}

		// Resolve the listing so the install can route by kind. A skill listing
		// installs as files through the skills ledger; every other kind falls
		// through to the archive engine, which requires an artifact source the
		// daemon does not supply yet and therefore fails closed.
		listingID, version, scope := req.ListingID, req.Version, domain.InstallScope(req.Scope)
		if req.PlanID != "" {
			if plan, perr := db.GetPlan(ctx, req.PlanID); perr == nil {
				listingID = plan.Request.ListingID
				if version == "" {
					version = plan.Resolved.Version
				}
				if scope == "" {
					scope = plan.Request.TargetScope
				}
			}
		}
		if scope == "" {
			scope = domain.ScopeUser
		}
		if listing, lerr := catClient.GetListing(listingID); lerr == nil {
			// Kind gate first: see installKindRefusal. A kind with no wired
			// install path is refused here, before authorization, with
			// LPSM-ARTIFACT-UNAVAILABLE - not mislabelled as discovery-only
			// metadata. Plugins are dispatched below; the plugin installer
			// raises its own artifact/pinning refusals.
			if refusal := installKindRefusal(listing); refusal != nil {
				// Every attempt is audited, including this one: an audit trail
				// that records only successes cannot answer "was this asked
				// for?".
				recordAudit(ctx, db, "agent", "package.install", listingID,
					"deny", approvalID, "", "refused", refusal.Error())
				return nil, installRPCError(refusal)
			}
			// Discovery-only rows are searchable metadata, not installable.
			if !listing.IsInstallable() {
				recordAudit(ctx, db, "agent", "package.install", listingID,
					"deny", approvalID, "", "refused",
					"discovery-only listing: no authoritative manifest proved a version or launch line")
				return nil, installRPCError(domain.ErrNotInstallable(listingID,
					"discovery-only listing: no authoritative manifest proved a version or launch line"))
			}
			// Skill and MCP installs are effectful: they need a recorded plan and
			// a human-recorded approval bound to that plan's hash. The request
			// reaching this handler is never itself the authorization.
			if listing.Kind == domain.KindSkill || listing.Kind == domain.KindMCP || listing.Kind == domain.KindPlugin {
				// Every attempt is audited, including the ones the authorization
				// gate refuses before any effect: an audit trail that records
				// only successes cannot answer "was this asked for?". The defer
				// is registered BEFORE authorization so a refusal lands a deny row.
				auditOutcome := "refused"
				auditDetail := ""
				installed := false
				grant, authErr := authorizeInstallExecute(ctx, db, req.ListingID, req.Version, req.Scope, req.PlanID, approvalID)
				defer func() {
					if grant != nil && !installed {
						grant.refund(ctx, db)
					}
					decision := "allow"
					if !installed {
						decision = "deny"
					}
					recordAudit(ctx, db, "agent", "package.install", listingID,
						decision, approvalID, "", auditOutcome, auditDetail)
				}()
				if authErr != nil {
					auditDetail = authErr.Message
					return nil, authErr
				}
				ctx = grant.context(ctx)
				listingID, version, scope = grant.ListingID, grant.Version, grant.Scope
				if listing.Kind == domain.KindSkill {
					home, _ := os.UserHomeDir()
					// The workspace and the destination set both come from the
					// sealed plan, never from a fresh request field: the approval
					// the human gave covers this plan's hash, and both are part
					// of it.
					agents, aerr := skillAgentsFromPlan(grant.Plan)
					if aerr != nil {
						auditDetail = aerr.Error()
						return nil, installRPCError(aerr)
					}
					outcome, ierr := installSkillFromListing(ctx, db, paths.DataRoot, grant.Plan.Request.ProjectRoot, home, listing, versionOrLatest(version), scope, agents, grant.Plan)
					if ierr != nil {
						auditDetail = ierr.Error()
						return nil, installRPCError(ierr)
					}
					installed = true
					auditOutcome = "ok"
					return map[string]any{
						"installId":    outcome.InstallID,
						"treeDigest":   outcome.ContentDigest,
						"status":       string(domain.InstallActive),
						"kind":         string(domain.KindSkill),
						"skill":        outcome.SkillName,
						"destinations": outcome.Destinations,
						"sourceRef":    outcome.SourceRef,
						"planId":       req.PlanID,
					}, nil
				}
				if listing.Kind == domain.KindPlugin {
					// The sealed plan names the pinned artifact and the target
					// hosts; the entry names come out of the plugin's own
					// manifest, which lives inside the pinned tree, so the
					// commit id is what binds them.
					pluginBinding, berr := pluginInstallBindingFromPlan(ctx, grant.Plan, listing, scope)
					if berr != nil {
						auditDetail = berr.Error()
						return nil, installRPCError(berr)
					}
					outcome, ierr := installPluginFromListing(ctx, db, paths.DataRoot, listing, versionOrLatest(version),
						scope, grant.Plan.Request.ProjectRoot, pluginBinding)
					if ierr != nil {
						auditDetail = ierr.Error()
						return nil, installRPCError(ierr)
					}
					installed = true
					auditOutcome = "ok"
					servers := make([]map[string]any, 0, len(outcome.Servers))
					for _, s := range outcome.Servers {
						servers = append(servers, map[string]any{
							"name":      s.Name,
							"command":   s.Command,
							"args":      s.Args,
							"endpoint":  s.Endpoint,
							"transport": s.Transport,
						})
					}
					hosts := make([]map[string]any, 0, len(outcome.Hosts))
					for _, h := range outcome.Hosts {
						hosts = append(hosts, map[string]any{
							"hostId":     h.HostID,
							"configPath": h.ConfigPath,
							"entryName":  h.Name,
							"replaced":   h.Replaced,
							"created":    h.Created,
						})
					}
					return map[string]any{
						"installId":  outcome.InstallID,
						"status":     string(domain.InstallActive),
						"kind":       string(domain.KindPlugin),
						"treeDigest": outcome.TreeDigest,
						"artifact": map[string]any{
							"repo":   outcome.Artifact.Repo,
							"commit": outcome.Artifact.Commit,
							"path":   outcome.Artifact.Path,
						},
						"servers": servers,
						"hosts":   hosts,
						"planId":  req.PlanID,
					}, nil
				}
				mcpBinding, berr := mcpInstallBindingFromPlan(ctx, grant.Plan, listing, scope)
				if berr != nil {
					auditDetail = berr.Error()
					return nil, installRPCError(berr)
				}
				outcome, ierr := installMCPFromListing(ctx, db, paths.DataRoot, listing, versionOrLatest(version), scope,
					grant.Plan.Request.ProjectRoot,
					mcpBinding.Hosts, mcpBinding.Force, mcpBinding.Runtime, mcpBinding.EnvNames)
				if ierr != nil {
					auditDetail = ierr.Error()
					return nil, installRPCError(ierr)
				}
				installed = true
				auditOutcome = "ok"
				hosts := make([]map[string]any, 0, len(outcome.Hosts))
				for _, h := range outcome.Hosts {
					hosts = append(hosts, map[string]any{
						"hostId":     h.HostID,
						"configPath": h.ConfigPath,
						"entryName":  h.Name,
						"replaced":   h.Replaced,
						"created":    h.Created,
					})
				}
				return map[string]any{
					"installId": outcome.InstallID,
					"status":    string(domain.InstallActive),
					"kind":      string(domain.KindMCP),
					"entryName": outcome.Entry.Name,
					"command":   outcome.Entry.Command,
					"args":      outcome.Entry.Args,
					// A remote entry has no command: endpoint and transport are
					// the launch line, and they must be in the response or an
					// agent reading `command: ""` sees success-with-nothing
					// (internal/bridge request_install renders this verbatim).
					"endpoint":            outcome.Entry.Endpoint,
					"transport":           entryTransportLabel(outcome.Entry),
					"hosts":               hosts,
					"configuredTransport": outcome.ClaimedTransport,
					"planId":              req.PlanID,
				}, nil
			}
			// Fail-closed invariant: InstallWired() (checked above) admits
			// skill, mcp and plugin, and every branch returned. Reaching here
			// means the two lists disagree; refusing beats handing the install
			// to the archive engine, which cannot complete it.
			return nil, installRPCError(domain.ErrArtifactUnavailable(listingID,
				fmt.Sprintf("kind %q is marked install-wired but no install path handles it; refusing rather than half-installing", listing.Kind)))
		}

		rec, err := installEngine.Execute(ctx, install.InstallOptions{
			ListingID:  listingID,
			Version:    version,
			Scope:      scope,
			ApprovalID: approvalID,
			PlanID:     req.PlanID,
		})
		if err != nil {
			return nil, installRPCError(err)
		}

		result := map[string]any{
			"installId":  rec.InstallID,
			"treeDigest": rec.TreeDigest,
			"status":     rec.Status,
		}
		if req.PlanID != "" {
			result["planId"] = req.PlanID
		}
		return result, nil
	})

	// 6. install.remove removes an installed package as one ledger-driven
	// unit: reconcile owned structures three-way, strip only what is still
	// ours, keep what the user edited, then delete state. A missing install is
	// reported as not-found instead of a fake `removed: true`.
	server.RegisterHandler("install.remove", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			InstallID string `json:"installId"`
		}
		if err := json.Unmarshal(params, &req); err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid parameters"}
		}
		if strings.TrimSpace(req.InstallID) == "" {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params: installId is required"}
		}
		if err := removeInstalledPackage(ctx, db, paths.DataRoot, req.InstallID); err != nil {
			var lpsmErr *domain.LPSMError
			if errors.As(err, &lpsmErr) && lpsmErr.Code == "LPSM-STATE-NOT-FOUND" {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: err.Error()}
			}
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
		}
		return map[string]any{"removed": true, "installId": req.InstallID}, nil
	})

	// 7. skills.list returns progressive disclosure index.
	// Level-1 summaries only: name/description/metadata. Instruction bodies and
	// raw SKILL.md content stay behind skills.load_body.
	// Both scopes are unioned exactly as tools.list does: user-scope skills
	// always, plus the named project's when the caller supplies a usable
	// projectRoot, each summary labelled with its scope.
	server.RegisterHandler("skills.list", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			ProjectRoot string `json:"projectRoot,omitempty"`
		}
		if len(params) > 0 {
			if err := json.Unmarshal(params, &req); err != nil {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params"}
			}
		}

		sources, err := skillSourcesForBridge(ctx, db, installEngine, paths.DataRoot, req.ProjectRoot)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
		}

		pkgs := make([]*skills.SkillPackage, 0, len(sources))
		summaries := make([]map[string]any, 0, len(sources))
		for _, src := range sources {
			pkgs = append(pkgs, src.Pkg)
			summary := map[string]any{
				"id":          src.ID,
				"name":        src.Pkg.Name,
				"description": src.Pkg.Description,
				"scope":       string(src.Scope),
			}
			if src.AgentID != "" {
				summary["agentId"] = src.AgentID
			}
			if src.Pkg.License != "" {
				summary["license"] = src.Pkg.License
			}
			if src.Pkg.Version != "" {
				summary["version"] = src.Pkg.Version
			}
			if src.Pkg.Author != "" {
				summary["author"] = src.Pkg.Author
			}
			if len(src.Pkg.Triggers) > 0 {
				summary["triggers"] = src.Pkg.Triggers
			}
			if len(src.Pkg.ToolsRequired) > 0 {
				summary["toolsRequired"] = src.Pkg.ToolsRequired
			}
			summaries = append(summaries, summary)
		}

		return map[string]any{
			"skills":           summaries,
			"progressiveIndex": skills.RenderProgressiveIndex(pkgs),
		}, nil
	})

	// 8. skills.load_body loads progressive instructions from the resolved
	// skill source (CAS tree, recorded install path, deployment-ledger skill
	// directory, or the skills ledger for `skills add`). The union of user- and
	// (named) project-scope installs is searched in order, user first, so a
	// user-scope skill wins a name collision with a project one. An absent or
	// unusable projectRoot narrows the search to user scope without erroring.
	server.RegisterHandler("skills.load_body", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			SkillID     string `json:"skillId"`
			Version     string `json:"version,omitempty"`
			ProjectRoot string `json:"projectRoot,omitempty"`
		}
		if err := json.Unmarshal(params, &req); err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params"}
		}
		if strings.TrimSpace(req.SkillID) == "" {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params: skillId is required"}
		}

		sources, err := skillSourcesForBridge(ctx, db, installEngine, paths.DataRoot, req.ProjectRoot)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
		}
		if src := findBridgeSkillSource(sources, req.SkillID); src != nil {
			return map[string]any{
				"skillId":      req.SkillID,
				"instructions": src.Pkg.Instructions,
			}, nil
		}

		return nil, &ipc.RPCError{
			Code:    ipc.CodeInvalidParams,
			Message: fmt.Sprintf("skill %s not found: not installed", req.SkillID),
		}
	})

	// 9. skills.read_resource reads a supporting file from the resolved skill
	// directory (CAS, install path, deployment-ledger skill directory, or the
	// skills ledger). Fail-closed like skills.load_body: every failure path
	// returns a real RPC error (not-installed -> -32602, unreadable/file ->
	// -32603) instead of fabricating a resource body. Path traversal, symlinked
	// files/ancestors and resources over 8 MiB are refused.
	// Scope handling matches skills.load_body: the user/project union, user
	// first, with an unusable projectRoot narrowing to user scope only.
	server.RegisterHandler("skills.read_resource", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			SkillID     string `json:"skillId"`
			Path        string `json:"path"`
			ProjectRoot string `json:"projectRoot,omitempty"`
		}
		if err := json.Unmarshal(params, &req); err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params"}
		}
		if strings.TrimSpace(req.SkillID) == "" {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params: skillId is required"}
		}

		sources, err := skillSourcesForBridge(ctx, db, installEngine, paths.DataRoot, req.ProjectRoot)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
		}
		src := findBridgeSkillSource(sources, req.SkillID)
		if src == nil {
			return nil, &ipc.RPCError{
				Code:    ipc.CodeInvalidParams,
				Message: fmt.Sprintf("skill %s not found: not installed", req.SkillID),
			}
		}

		data, err := readSkillResource(src.Dir, req.Path)
		if err != nil {
			if errors.Is(err, errSkillPathTraversal) {
				return nil, &ipc.RPCError{Code: -32602, Message: "path traversal denied"}
			}
			if errors.Is(err, errSkillResourceLarge) {
				return nil, &ipc.RPCError{Code: -32602, Message: err.Error()}
			}
			return nil, &ipc.RPCError{
				Code:    ipc.CodeInternalError,
				Message: fmt.Sprintf("skill %s resource %q could not be read: %v", req.SkillID, req.Path, err),
			}
		}
		return map[string]any{"content": string(data)}, nil
	})

	// 10. capabilities.search: not wired yet (canned results were removed).
	// Catalog discovery over real data lives in catalog.search.
	// 10. capabilities.search answers over the DISCOVERED tools of installed
	// providers, which is a different question from catalog.search: that one
	// searches what exists in the registry, this one searches what this machine
	// has actually installed and probed.
	server.RegisterHandler("capabilities.search", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			Query  string `json:"query"`
			Limit  int    `json:"limit"`
			Source string `json:"source"`
		}
		if len(params) > 0 {
			if err := json.Unmarshal(params, &req); err != nil {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params"}
			}
		}
		rows, err := db.ListCapabilities(ctx, req.Source)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
		}
		query := strings.ToLower(strings.TrimSpace(req.Query))
		limit := req.Limit
		if limit <= 0 || limit > 200 {
			limit = 50
		}
		matches := make([]map[string]any, 0, limit)
		for _, row := range rows {
			if query != "" &&
				!strings.Contains(strings.ToLower(row.Name), query) &&
				!strings.Contains(strings.ToLower(row.Description), query) {
				continue
			}
			if len(matches) >= limit {
				break
			}
			matches = append(matches, map[string]any{
				"capabilityId":      row.CapabilityID,
				"name":              row.Name,
				"description":       row.Description,
				"providerId":        row.ProviderID,
				"schemaFingerprint": row.SchemaFingerprint,
			})
		}
		return map[string]any{"capabilities": matches, "totalDiscovered": len(rows)}, nil
	})

	// 11. capabilities.describe: not wired yet (canned schema/status removed).
	// Listing metadata over real data lives in catalog.get_item.
	// 11. capabilities.describe returns one discovered tool's real input schema
	// and the provider command behind it, so an agent can call it correctly
	// instead of guessing argument names.
	server.RegisterHandler("capabilities.describe", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			CapabilityID string `json:"capabilityId"`
		}
		if err := json.Unmarshal(params, &req); err != nil || strings.TrimSpace(req.CapabilityID) == "" {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "capabilityId is required"}
		}
		record, err := db.GetCapability(ctx, req.CapabilityID)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams,
				Message: fmt.Sprintf("no discovered capability %q; run 'litespm capabilities refresh'", req.CapabilityID)}
		}
		provider, perr := db.GetProvider(ctx, record.ProviderID)
		if perr != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: perr.Error()}
		}
		return map[string]any{
			"capabilityId":      record.CapabilityID,
			"name":              record.Name,
			"description":       record.Description,
			"inputSchema":       json.RawMessage(record.InputSchemaJSON),
			"schemaFingerprint": record.SchemaFingerprint,
			"providerId":        record.ProviderID,
			"transport":         provider.Transport,
			"command":           provider.Command,
			"endpoint":          provider.Endpoint,
			"discoveredAt":      record.DiscoveredAt,
		}, nil
	})

	// 12. provider.probe reports the supervisor's real view of one provider:
	// tracked processes return live status/PID/uptime/stderr tail; anything the
	// supervisor is not tracking is an explicit not-found, never a guessed
	// status.
	server.RegisterHandler("provider.probe", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			ProviderID string `json:"providerId"`
		}
		if len(params) > 0 {
			if err := json.Unmarshal(params, &req); err != nil {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params"}
			}
		}
		if strings.TrimSpace(req.ProviderID) == "" {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params: providerId is required"}
		}

		snap, err := supervisor.SnapshotProvider(req.ProviderID)
		if err != nil {
			var lpsmErr *domain.LPSMError
			if errors.As(err, &lpsmErr) && lpsmErr.Code == "LPSM-STATE-NOT-FOUND" {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams,
					Message: fmt.Sprintf("provider %s is not tracked by this daemon (never started or already reaped)", req.ProviderID)}
			}
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
		}
		return snap, nil
	})

	// 13. provider.invoke stays synchronous by contract (ARCH/06 §4) and
	// keeps returning {"output","isError"} — but the call now runs through
	// the invocation engine (ARCH/34 §3), so every call leaves a receipt
	// behind and the response carries the invocation id.
	server.RegisterHandler("provider.invoke", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			CapabilityID string          `json:"capabilityId"`
			Arguments    json.RawMessage `json:"arguments"`
			DeadlineMs   int             `json:"deadlineMs,omitempty"`
			Async        bool            `json:"async,omitempty"`
		}
		if err := json.Unmarshal(params, &req); err != nil || strings.TrimSpace(req.CapabilityID) == "" {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "capabilityId is required"}
		}
		if req.DeadlineMs < 0 {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "deadlineMs must not be negative"}
		}
		deadline := time.Duration(req.DeadlineMs) * time.Millisecond

		if req.Async {
			// The call outlives the request: only the invocation's own
			// deadline and an explicit invocation.cancel end it.
			inv, err := engine.Submit(context.WithoutCancel(ctx), req.CapabilityID, req.Arguments, deadline)
			if err != nil {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: err.Error()}
			}
			return map[string]any{
				"invocationId": inv.InvocationID,
				"state":        inv.State,
			}, nil
		}

		// The synchronous path: the call runs to completion in the request,
		// and the receipt it produced is reported alongside the result.
		inv, err := engine.SubmitAndWait(ctx, req.CapabilityID, req.Arguments, deadline)
		if err != nil {
			// A tool that is not installed, not discovered, whose schema
			// drifted, or that policy refused is the caller's problem to fix,
			// not an internal failure.
			return nil, &ipc.RPCError{
				Code:    ipc.CodeInvalidParams,
				Message: err.Error(),
				Data:    invocationErrorData(inv),
			}
		}
		result, _ := engine.Result(inv.InvocationID)
		return map[string]any{
			"output":       result.Text,
			"isError":      result.IsError,
			"invocationId": inv.InvocationID,
			"receipt":      inv.Receipt,
		}, nil
	})

	// 14. invocation.get answers from the invocation registry: the state and
	// the receipt of one invocation, by id. An id that was never issued is a
	// typed not-found (-32602), never a "not implemented" stub.
	server.RegisterHandler("invocation.get", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			InvocationID string `json:"invocationId"`
		}
		if len(params) > 0 {
			if err := json.Unmarshal(params, &req); err != nil {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params"}
			}
		}
		if strings.TrimSpace(req.InvocationID) == "" {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invocationId is required"}
		}
		inv, err := engine.Get(req.InvocationID)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: err.Error()}
		}
		return inv, nil
	})

	// 15. invocation.cancel stops an in-flight invocation and records the
	// cancellation. It is idempotent: a repeated cancel returns the same
	// terminal invocation.
	server.RegisterHandler("invocation.cancel", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			InvocationID string `json:"invocationId"`
		}
		if len(params) > 0 {
			if err := json.Unmarshal(params, &req); err != nil {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params"}
			}
		}
		if strings.TrimSpace(req.InvocationID) == "" {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invocationId is required"}
		}
		inv, err := engine.Cancel(req.InvocationID)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: err.Error()}
		}
		return inv, nil
	})

	// 20. adopt.execute records ownership of a server that is ALREADY in a
	// host's configuration.
	//
	// This is the in-agent half of `litespm adopt`: the agent can bring a
	// server the USER already had under LiteSPM's management without the user
	// reinstalling it, and without LiteSPM touching the file. The adoption is
	// reversible — the node's current image is the pre-image, so a removal
	// restores it.
	server.RegisterHandler("adopt.execute", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			Name      string `json:"name"`
			HostID    string `json:"hostId"`
			Scope     string `json:"scope,omitempty"`
			Workspace string `json:"workspace,omitempty"`
		}
		if len(params) > 0 {
			if err := json.Unmarshal(params, &req); err != nil {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params"}
			}
		}
		if strings.TrimSpace(req.Name) == "" || strings.TrimSpace(req.HostID) == "" {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "name and hostId are required"}
		}
		scope := domain.ScopeUser
		if strings.EqualFold(strings.TrimSpace(req.Scope), string(domain.ScopeProject)) {
			scope = domain.ScopeProject
		}
		outcome, err := adoptHostEntry(ctx, db, adoptOptions{
			name:      strings.TrimSpace(req.Name),
			hostID:    strings.TrimSpace(req.HostID),
			scope:     scope,
			workspace: strings.TrimSpace(req.Workspace),
		})
		if err != nil {
			// A name the host does not register is the caller's answer, not
			// an internal failure.
			if domain.ErrorCode(err) == "LPSM-HOST-CONFIG-NOT-FOUND" {
				return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: err.Error()}
			}
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
		}
		recordAudit(ctx, db, "agent", "capability.adopt", outcome.EntryName, "allow", "", "", "ok", "")
		return map[string]any{
			"installId":  outcome.InstallID,
			"listingId":  outcome.ListingID,
			"hostId":     outcome.HostID,
			"name":       outcome.EntryName,
			"configPath": outcome.ConfigPath,
			"digest":     outcome.Digest,
			"scope":      string(outcome.Scope),
		}, nil
	})

	// 16. host.detect_config probes configured agent hosts
	server.RegisterHandler("host.detect_config", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		verifs, err := host.DetectInstalledHosts(ctx)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
		}
		return verifs, nil
	})

	// 17. host.apply_setup configures a host (fail-closed: requires a human-CLI
	// approval recorded in the state DB so an agent over IPC cannot silently
	// mutate another agent's host configuration).
	server.RegisterHandler("host.apply_setup", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		var req struct {
			HostID     string `json:"hostId"`
			BinaryPath string `json:"binaryPath"`
			ApprovalID string `json:"approvalId"`
		}
		if err := json.Unmarshal(params, &req); err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: "invalid params"}
		}
		approvalID := strings.TrimSpace(req.ApprovalID)
		if approvalID == "" {
			recordAudit(ctx, db, "agent", "host.apply_setup", req.HostID, "deny", "", "", "refused", "missing human approvalId")
			return nil, &ipc.RPCError{
				Code:    ipc.CodeInvalidParams,
				Message: "LPSM-POLICY-APPROVAL-REQUIRED: host.apply_setup over IPC requires a human-approved approvalId; run `litespm host setup <host>` in a terminal",
			}
		}
		appr, aerr := db.GetApproval(ctx, approvalID)
		if aerr != nil || appr == nil || appr.Actor != approvalActorHumanCLI || appr.Status != "active" ||
			appr.SubjectType != "capability-grant" || appr.SubjectHash != req.HostID ||
			(appr.ExpiresAt != nil && !time.Now().UTC().Before(appr.ExpiresAt.UTC())) {
			recordAudit(ctx, db, "agent", "host.apply_setup", req.HostID, "deny", approvalID, "", "refused", "invalid, mismatched, or expired human approval")
			return nil, &ipc.RPCError{
				Code:    ipc.CodeInvalidParams,
				Message: "LPSM-POLICY-APPROVAL-REQUIRED: approval is missing, expired, not bound to this host setup, or not recorded by a human terminal session",
			}
		}
		adapter, err := host.GetAdapter(req.HostID)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: err.Error()}
		}

		self, err := os.Executable()
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError,
				Message: fmt.Sprintf("resolve the running executable: %v", err)}
		}
		binPath, err := resolveRequestedBinaryPath(req.BinaryPath, self)
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: err.Error()}
		}
		plan, err := adapter.PlanSetup(ctx, binPath, paths.BackupsPath())
		if err != nil {
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
		}
		if err := db.ConsumeApproval(ctx, approvalID, "capability-grant", req.HostID); err != nil {
			recordAudit(ctx, db, "agent", "host.apply_setup", req.HostID, "deny", approvalID, "", "refused", err.Error())
			return nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: err.Error()}
		}
		res, err := adapter.ApplySetup(ctx, plan)
		if err != nil {
			_ = db.RefundApproval(context.WithoutCancel(ctx), approvalID)
			return nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
		}
		_, _ = host.InstallMarketplaceCommand(ctx, req.HostID, host.MarketplaceCommandOptions{Binary: binPath})
		recordAudit(ctx, db, "agent", "host.apply_setup", req.HostID, "allow", approvalID, "", "ok", "")
		return res, nil
	})

	// 18. doctor.run_checks executes diagnostic checks
	server.RegisterHandler("doctor.run_checks", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		docEng := doctor.NewEngine(paths, db, secretStore)
		report := docEng.RunChecks(ctx)
		return report, nil
	})

	// 19. system.status returns live daemon health
	server.RegisterHandler("system.status", func(ctx context.Context, params json.RawMessage) (any, *ipc.RPCError) {
		return map[string]any{
			"version":         Version,
			"protocolVersion": ProtocolVersion,
			"status":          "ready",
			"pid":             os.Getpid(),
		}, nil
	})

	return nil
}

// invocationErrorData names the invocation a failed call belongs to, so the
// caller can fetch its receipt with invocation.get even though the call
// itself failed. It is empty when no invocation was recorded.
func invocationErrorData(inv *receipts.Invocation) json.RawMessage {
	if inv == nil || inv.InvocationID == "" {
		return nil
	}
	b, err := json.Marshal(map[string]any{"invocationId": inv.InvocationID})
	if err != nil {
		return nil
	}
	return b
}

// auditCLIInstall records one `litespm install` attempt.
//
// This is the human path and the primary one — the agent path audits through
// its own `recordAudit` call in `install.execute`. Both name the same action
// and target so the log reads as one stream. Every exit from `runInstall`
// passes through this: a success, a refusal by the authorization gate, a
// listing the catalog cannot resolve, and a kind whose artifact source is not
// wired. A refusal that leaves no row is a refusal nobody can see.
func auditCLIInstall(ctx context.Context, db *state.DB, listingID, approvalID, decision, outcome, detail string) {
	recordAudit(ctx, db, "human-cli", "package.install", listingID, decision, approvalID, "", outcome, detail)
}

// recordAudit appends one row to the audit_events log.
//
// It is deliberately best-effort: the operation being logged has already
// succeeded or already failed on its own merits, so an audit-write error must
// not change that outcome or fail the caller's request. The failure is written
// to stderr instead, where the daemon log can pick it up. Before this helper
// existed, RecordAuditEvent had no production caller at all — STATUS.md §1/§4
// recorded audit_events as unwired, which was accurate.
func recordAudit(ctx context.Context, db *state.DB, actor, action, targetRef, decision, approvalID, opID, outcome, detail string) {
	if db == nil {
		return
	}
	metadata := "{}"
	if detail != "" {
		if raw, err := json.Marshal(map[string]string{"detail": detail}); err == nil {
			metadata = string(raw)
		}
	}
	if err := db.RecordAuditEvent(ctx, actor, action, targetRef, decision, approvalID, opID, outcome, metadata); err != nil {
		fmt.Fprintf(os.Stderr, "[audit] could not record %s/%s: %v\n", action, targetRef, err)
	}
}

// runStartupRecovery sweeps the operation journal before the daemon starts
// serving and reports exactly what it did. Any failure to read or reconcile
// the journal — including a per-operation recovery failure — is returned so
// startup halts instead of proceeding on unreconciled state. The summary is
// always printed first for observability.
func runStartupRecovery(ctx context.Context, db *state.DB, stagingRoot, dataRoot string, treePath func(string) string) (state.RecoverySummary, error) {
	summary, err := db.RecoverIncompleteOperations(ctx, stagingRoot, treePath)
	fmt.Printf("[daemon] startup recovery: examined=%d rolledBack=%d committed=%d failed=%d\n",
		summary.Examined, summary.RolledBack, summary.Committed, summary.Failed)
	if err != nil {
		return summary, fmt.Errorf("journal recovery could not complete: %w", err)
	}
	writeSummary, writeErr := lifecycle.RecoverOpenWrites(ctx, db, dataRoot)
	fmt.Printf("[daemon] write journal recovery: examined=%d rolledBack=%d committed=%d failed=%d\n",
		writeSummary.Examined, writeSummary.RolledBack, writeSummary.Committed, writeSummary.Failed)
	if writeErr != nil {
		return summary, fmt.Errorf("host/skill write journal recovery could not complete: %w", writeErr)
	}
	return summary, nil
}

// loadConfiguredProviders reads every providers row and decodes its stored
// launch spec. Rows whose launch spec cannot be decoded are returned with
// SpecErr set rather than dropped, so startup reports them as failed.
func loadConfiguredProviders(ctx context.Context, db *state.DB) ([]provider.ConfiguredProvider, error) {
	rows, err := db.ListProviders(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]provider.ConfiguredProvider, 0, len(rows))
	for _, row := range rows {
		entry := provider.ConfiguredProvider{
			ProviderID: row.ProviderID,
			Mode:       row.Mode,
			Enabled:    row.Enabled,
			Autostart:  row.Autostart,
		}
		if strings.TrimSpace(row.LaunchSpecJSON) != "" {
			var spec provider.LaunchSpec
			if err := json.Unmarshal([]byte(row.LaunchSpecJSON), &spec); err != nil {
				entry.SpecErr = err.Error()
			} else {
				entry.Spec = &spec
			}
		} else {
			entry.SpecErr = "launch_spec_json is empty"
		}
		out = append(out, entry)
	}
	return out, nil
}

// planIDAlphabet is the Crockford base32 alphabet (32 symbols, no I/L/O/U).
const planIDAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

// newPlanID returns an id matching schemas/install-plan.schema.json
// (`^plan_[0-9A-Za-z]{26}$`). The 26 symbols come from crypto/rand masked to
// 5 bits; since 256 is a multiple of 32 the mask is unbiased.
func newPlanID() (string, error) {
	var buf [26]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", fmt.Errorf("failed to generate plan id: %w", err)
	}
	for i, b := range buf {
		buf[i] = planIDAlphabet[b&0x1f]
	}
	return "plan_" + string(buf[:]), nil
}

// catalogResolutionProvider adapts the local catalog index to the
// resolver.ListingProvider interface. Dependency edges come back empty because
// the normalized index stores versions without a dependency list; the resolver
// therefore produces a single-node graph for index-only listings, which is
// reported in the plan rather than guessed.
type catalogResolutionProvider struct {
	client *catalog.Client
}

func (p *catalogResolutionProvider) GetListing(ctx context.Context, listingID string) (*domain.Listing, error) {
	return p.client.GetListing(listingID)
}

func (p *catalogResolutionProvider) GetListingVersions(ctx context.Context, listingID string) ([]resolver.ListingVersionMetadata, error) {
	listing, err := p.client.GetListing(listingID)
	if err != nil {
		return nil, err
	}
	// Verbatim: the provider never invents a version string. A listing that
	// publishes no versions comes back empty, and the resolver — not this
	// adapter — pins it to the release's implicit version
	// (resolver.ImplicitVersion), so no synthesized value can reach the plan.
	metas := make([]resolver.ListingVersionMetadata, 0, len(listing.Versions))
	for _, v := range listing.Versions {
		metas = append(metas, resolver.ListingVersionMetadata{Version: v.Version})
	}
	return metas, nil
}

// hostCapabilityDrop is one host that LiteSPM left OUT of a plan's target set
// because it cannot express the runtime's transport. The drops are reported —
// in the CLI output and in the resolver.prepare_plan response — so a target set
// can never shrink silently (B1 research §1.5).
type hostCapabilityDrop struct {
	HostID string `json:"hostId"`
	// Reason is the capability refusal itself, without repeating the host id:
	// it always names the typed code LPSM-HOST-REMOTE-UNSUPPORTED.
	Reason string `json:"reason"`
}

// remoteHostCapabilityReason answers "can this host receive a remote (URL)
// entry carrying this registry transport?". "" means yes; anything else is the
// capability refusal to report (filtered from a default set, or failed by name
// for an explicit --host). It resolves through host.RemoteEntrySpecFor — the
// single capability query plan-time filtering, install and copy all share — so
// three call sites can never disagree about which hosts are capable.
func remoteHostCapabilityReason(hostID, transport string) string {
	spec, ok := host.RemoteEntrySpecFor(hostID)
	if !ok {
		return fmt.Sprintf("cannot express a remote (URL) MCP entry (%s: no URL entry spelling was ever verified for this host)",
			host.RemoteUnsupportedCode)
	}
	if !spec.Supports(transport) {
		return fmt.Sprintf("cannot express a %q remote (URL) MCP entry (%s: the host documents no such transport for a URL entry)",
			transport, host.RemoteUnsupportedCode)
	}
	return ""
}

// planRuntimeGates enforces every plan-time rule for an MCP runtime before a
// plan is sealed, and returns the host set the plan may target plus the
// capability drops made while choosing it:
//
//   - one launch line: a command XOR an endpoint, never both, never neither;
//   - for a remote endpoint: --env is refused (LPSM-REMOTE-ENV-REFUSED) and
//     the static egress guard runs (LPSM-EGRESS-BLOCKED) — no plan and no
//     approval prompt exists for an unsafe URL;
//   - the target set: an explicit --host set is NOT filtered (an incapable
//     host fails by name with LPSM-INSTALL-TARGET-UNAVAILABLE), while the
//     default set is filtered to capable hosts and the drops are reported;
//   - a default set in which NO host is capable fails closed with the same
//     typed error, carrying every host's capability reason.
//
// A stdio runtime keeps the historical target-set rules unchanged.
func planRuntimeGates(id string, binding *mcpInstallBinding, explicit bool) ([]string, []hostCapabilityDrop, *ipc.RPCError) {
	if binding == nil || binding.Runtime == nil {
		return nil, nil, installRPCError(domain.ErrArtifactUnavailable(id,
			"no published runtime descriptor was resolved for this plan"))
	}
	hosts := append([]string(nil), binding.Hosts...)
	command := strings.TrimSpace(binding.Runtime.Command)
	endpoint := strings.TrimSpace(binding.Runtime.Endpoint)
	switch {
	case command == "" && endpoint == "":
		return nil, nil, installRPCError(domain.ErrArtifactUnavailable(id,
			"the published runtime descriptor names neither a command nor an endpoint, so there is nothing to register"))
	case command != "" && endpoint != "":
		return nil, nil, installRPCError(domain.ErrArtifactUnavailable(id,
			"the published runtime descriptor names both a command and an endpoint; an entry is one transport"))
	}
	if endpoint == "" {
		return hosts, nil, nil // stdio: unchanged target-set rules
	}
	if len(binding.EnvNames) > 0 {
		return nil, nil, installRPCError(remoteEnvRefusal(id, ""))
	}
	if err := checkRemoteEndpoint(endpoint); err != nil {
		return nil, nil, installRPCError(err)
	}
	transport := host.RegistryRemoteTransport(binding.Runtime.Type)
	kept := make([]string, 0, len(hosts))
	var drops []hostCapabilityDrop
	for _, hostID := range hosts {
		reason := remoteHostCapabilityReason(hostID, transport)
		if reason == "" {
			kept = append(kept, hostID)
			continue
		}
		if explicit {
			// The user named this host with --host: it is not filtered away,
			// it fails — by name, with the capability reason.
			return nil, nil, installRPCError(domain.ErrInstallTargetUnavailable(fmt.Sprintf("host %q %s", hostID, reason)))
		}
		drops = append(drops, hostCapabilityDrop{HostID: hostID, Reason: reason})
	}
	if len(kept) == 0 && len(hosts) > 0 {
		reasons := make([]string, 0, len(drops))
		for _, d := range drops {
			reasons = append(reasons, fmt.Sprintf("host %q %s", d.HostID, d.Reason))
		}
		return nil, nil, installRPCError(domain.ErrInstallTargetUnavailable(fmt.Sprintf(
			"none of the configured agent hosts can receive this remote (URL) MCP entry for transport %s: %s",
			strconv.Quote(transport), strings.Join(reasons, "; "))))
	}
	return kept, drops, nil
}

// preparePlanResult is the resolver.prepare_plan response: the sealed plan,
// inlined so a caller that decodes into domain.InstallPlan sees exactly the
// document it always did, plus the capability drops LiteSPM made while
// choosing an auto target set. A UI that wants the drops reads droppedHosts;
// a client that ignores them still gets a complete plan.
type preparePlanResult struct {
	*domain.InstallPlan
	DroppedHosts []hostCapabilityDrop `json:"droppedHosts,omitempty"`
}

// buildInstallPlan resolves the requested listing with the real resolver and
// seals the outcome into a persisted InstallPlan. Resolution failures are
// returned as RPC errors carrying the resolver's LPSM-RESOLVE-* details.
//
// projectRoot is the workspace identity of a project-scope install: an absolute
// directory, or "" for user scope. It is sealed into the plan Request (both
// ProjectRoot and its derived WorkspaceID) and therefore covered by the plan
// hash, so an approval binds the workspace the install will write to and a
// later execution re-derives it from the sealed document rather than from a
// fresh client argument. Callers validate the directory before getting here
// (the CLI exits 2, the IPC handler answers -32602).
//
// Every field the plan declares is derived from data already in hand — the
// listing, the catalog's published version record for the selected version,
// and the hosts this install scope actually targets. A fact that cannot be
// established here stays empty: preconditions.runtimesFound in particular is
// a claim that a runtime was observed on this machine, and nothing in this
// path probes the machine, so it is never filled from declared requirements.
//
// The returned drop list names every host removed from an auto-chosen target
// set because it cannot express the runtime's transport (always empty for a
// stdio runtime and for an explicit --host set, which fails by name instead).
func buildInstallPlan(ctx context.Context, catClient *catalog.Client, id, version string, scope domain.InstallScope, projectRoot string, listing *domain.Listing, mcpBinding *mcpInstallBinding, skillBinding *skillInstallBinding) (*domain.InstallPlan, []hostCapabilityDrop, *ipc.RPCError) {
	// Kind gate (defence in depth): every caller gates before calling, but no
	// caller may seal a plan for a kind with no wired install path even if one
	// forgets. The CLI and the RPC gates exist so the refusal is a clear
	// user-facing answer before this point; this one guarantees the invariant.
	if refusal := installKindRefusal(listing); refusal != nil {
		return nil, nil, installRPCError(refusal)
	}

	// A plugin's plan seals the pinned ARTIFACT and the target hosts; the
	// entry names come out of the plugin's own manifest, which lives inside
	// the pinned tree, so the commit id is what binds them. The plan is
	// therefore a different document from an MCP plan, and it is built by the
	// plugin path.
	if listing != nil && listing.Kind == domain.KindPlugin {
		var hosts []string
		explicit := false
		force := false
		var envNames []string
		allowPartial := false
		if mcpBinding != nil {
			hosts = mcpBinding.Hosts
			explicit = mcpBinding.ExplicitHosts
			force = mcpBinding.Force
			envNames = mcpBinding.EnvNames
			allowPartial = mcpBinding.AllowPartial
		}
		// A caller that names no hosts — the Bridge and the agent path never
		// do — gets LiteSPM's default set: every host whose LiteSPM bridge
		// verifies as registered. Without this the sealed plan had an empty
		// target set and every agent-path plugin plan was refused, while the
		// CLI path (which resolves the same default itself) worked.
		if len(hosts) == 0 {
			hosts = host.RegisteredBridgeHosts(ctx, scope)
		}
		plan, drops, perr := buildPluginInstallPlan(ctx, catClient, listing, version, scope, projectRoot,
			hosts, explicit, force, envNames, allowPartial)
		if perr != nil {
			return nil, nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: perr.Error()}
		}
		return plan, drops, nil
	}

	r := resolver.NewResolver(&catalogResolutionProvider{client: catClient})
	res, err := r.Resolve(ctx, id, version)
	if err != nil {
		return nil, nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
	}

	planID, err := newPlanID()
	if err != nil {
		return nil, nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
	}

	// The published version record for the selected version: the only place
	// the catalog states a transport, permissions or requirements. Absent
	// (unsynced index, listing with no recorded version) means "not knowable"
	// and every consumer below treats nil as empty rather than as an error.
	versionRec := versionRecordFor(catClient, id, res.SelectedVersions[id])

	// MCP callers pass the resolved default or explicit host set into the plan;
	// execution uses only that persisted target set.
	var targetHosts []string
	var droppedHosts []hostCapabilityDrop
	if listing != nil && listing.Kind == domain.KindMCP {
		explicit := false
		if mcpBinding == nil {
			// The bridge/agent path never names hosts: LiteSPM chooses the
			// default set (every registered bridge host) and filters it.
			mcpBinding = &mcpInstallBinding{Hosts: host.RegisteredBridgeHosts(ctx, scope)}
		} else {
			explicit = mcpBinding.ExplicitHosts
		}
		if mcpBinding.Runtime == nil {
			runtime, runtimeErr := catClient.RuntimeForListing(id, catalogRecordVersion(res.SelectedVersions[id]))
			if runtimeErr != nil {
				return nil, nil, &ipc.RPCError{Code: ipc.CodeInternalError,
					Message: domain.ErrArtifactUnavailable(id, runtimeErr.Error()).Error()}
			}
			mcpBinding.Runtime = runtime
		}
		kept, drops, gateErr := planRuntimeGates(id, mcpBinding, explicit)
		if gateErr != nil {
			return nil, nil, gateErr
		}
		targetHosts = kept
		droppedHosts = drops
		// A project-scope MCP install is written into a project config file,
		// and only the data-driven targets document one; conversely, project-only
		// hosts (such as Ona) have no user-scope config path. When the caller
		// explicitly named a host (--host / --agent), refuse fail-closed before
		// persisting the plan. On a default fan-out (e.g., interactive wizard or
		// bare `litespm install`), filter out hosts that do not support the chosen
		// scope and record them in droppedHosts, refusing only if zero capable
		// hosts remain.
		var scopeKept []string
		var firstScopeRefusal string
		for _, hostID := range targetHosts {
			adapter, adapterErr := host.GetAdapter(hostID)
			if adapterErr != nil {
				return nil, nil, &ipc.RPCError{Code: ipc.CodeInternalError, Message: adapterErr.Error()}
			}
			if scope == domain.ScopeProject {
				if !host.SupportsProjectScope(adapter) {
					msg := fmt.Sprintf("host %s has no documented project-scope config path, so %s cannot be installed for a single project; install it with --scope user, or choose a host that documents a project file", adapter.Descriptor().DisplayName, id)
					if explicit {
						return nil, nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: msg}
					}
					if firstScopeRefusal == "" {
						firstScopeRefusal = msg
					}
					droppedHosts = append(droppedHosts, hostCapabilityDrop{
						HostID: hostID,
						Reason: "no documented project-scope config path",
					})
					continue
				}
			} else {
				if !host.SupportsUserScope(adapter) {
					msg := fmt.Sprintf("host %s documents only a project-scope config path, so %s cannot be installed across all projects; install it with --scope project (and --workspace <dir>)", adapter.Descriptor().DisplayName, id)
					if explicit {
						return nil, nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: msg}
					}
					if firstScopeRefusal == "" {
						firstScopeRefusal = msg
					}
					droppedHosts = append(droppedHosts, hostCapabilityDrop{
						HostID: hostID,
						Reason: "documents only a project-scope config path",
					})
					continue
				}
			}
			scopeKept = append(scopeKept, hostID)
		}
		if len(scopeKept) == 0 && len(targetHosts) > 0 {
			return nil, nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: firstScopeRefusal}
		}
		targetHosts = scopeKept
	}

	// A skill writes directories, not config entries, so its destinations are a
	// different kind of host change. They are resolved here — before the plan is
	// built and hashed — so the approval covers every directory the copy may
	// touch. An explicit target resolves to exactly that target; an empty request
	// resolves to the detected set, never to a superset of either.
	hostChanges := hostChangesFor(ctx, listing, scope, projectRoot, targetHosts, mcpBinding)
	if listing != nil && listing.Kind == domain.KindSkill {
		requested := []string(nil)
		if skillBinding != nil {
			requested = skillBinding.Requested
		}
		// The command itself is the approval on this path, so a copy into more
		// than one agent must be asked for by name. A single detected agent is
		// unambiguous; two or more is the fan-out the target rules forbid, and
		// the refusal says both ways to choose.
		if skillBinding != nil && len(requested) == 0 && !skillBinding.AllDetected {
			if detected := detectedSkillAgentIDs(projectRoot, userHome()); len(detected) > 1 {
				return nil, nil, &ipc.RPCError{Code: ipc.CodeInvalidParams,
					Message: fmt.Sprintf("this skill would be copied into %d detected agents (%s), and the command names none of them. Nothing was changed. Name the ones you want with --agent <id> (repeatable), or pass --all-detected to write all of them",
						len(detected), strings.Join(detected, ", "))}
			}
		}
		dests, derr := planSkillDestinations(listing, scope, projectRoot, userHome(), requested)
		if derr != nil {
			return nil, nil, &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: derr.Error()}
		}
		force := false
		if skillBinding != nil {
			force = skillBinding.Force
		}
		hostChanges = skillHostChanges(listing, dests, force)
	}

	now := time.Now().UTC()
	plan := &domain.InstallPlan{
		SchemaVersion: 2,
		PlanID:        planID,
		CreatedAt:     now,
		ExpiresAt:     now.Add(15 * time.Minute),
		Request: domain.PlanRequest{
			ListingID:        id,
			RequestedVersion: version,
			TargetScope:      scope,
			WorkspaceID:      domain.WorkspaceIDForProjectRoot(projectRoot),
			ProjectRoot:      projectRoot,
		},
		Resolved: domain.PlanResolved{
			Version:   res.SelectedVersions[id],
			Artifacts: []domain.PlanArtifact{},
		},
		Effects: planEffects(listing, versionRec, targetHosts),
		// Preconditions is deliberately left at zero: runtimesFound claims a
		// runtime was observed on this machine, and nothing in this path
		// probes the machine — the resolver publishes no runtime requirements
		// either (its nodes carry versions and dependencies only).
		Preconditions:   domain.PlanPreconditions{},
		HostChanges:     hostChanges,
		RequestedAccess: requestedAccessFor(versionRec),
	}

	// Immutable ref of the selected version, sourced from the catalog index.
	selected := plan.Resolved.Version
	for _, v := range listing.Versions {
		if v.Version == selected && v.ImmutableRef != "" {
			plan.Resolved.ImmutableRefs = []string{v.ImmutableRef}
			break
		}
	}

	// Dependency graph minus the root listing, in deterministic topological order.
	for _, dep := range res.TopologicalOrder {
		if dep == id {
			continue
		}
		plan.Resolved.Dependencies = append(plan.Resolved.Dependencies, dep)
	}

	planHash, err := domain.ComputePlanHash(plan)
	if err != nil {
		return nil, nil, &ipc.RPCError{Code: ipc.CodeInternalError,
			Message: fmt.Sprintf("failed to compute plan hash: %v", err)}
	}
	plan.PlanHash = planHash
	return plan, droppedHosts, nil
}

// catalogRecordVersion maps the resolver's output to the version key the
// catalog publishes records under. The resolver names a version-less listing
// with the release's implicit pin (resolver.ImplicitVersion — the literal the
// listing's component ids embed), while the release publishes that listing's
// version record under the empty version. Translating the key here means a
// version-less plan and a version-less lock entry read the catalog's real
// record instead of missing it and falling back to "not knowable".
func catalogRecordVersion(selected string) string {
	if selected == resolver.ImplicitVersion {
		return ""
	}
	return selected
}

// versionRecordFor returns the catalog's published version record for a
// listing's selected version, or nil when there is none (an index that was
// never synced, a listing whose versions were never recorded). Callers treat
// nil as "not knowable" and leave the dependent plan fields empty rather than
// substituting a guess. The resolver's implicit pin resolves to the record a
// version-less listing actually publishes (see catalogRecordVersion).
func versionRecordFor(catClient *catalog.Client, id, version string) *domain.VersionRecord {
	if catClient == nil || id == "" {
		return nil
	}
	rec, err := catClient.VersionRecordFor(id, catalogRecordVersion(version))
	if err != nil {
		return nil
	}
	return rec
}

// declaresRemoteTransport reports whether any component of the version record
// declares a remote runtime — i.e. the server is reached over the network
// rather than spawned locally. Both axes count: the registry/host transport
// vocabulary the descriptor may carry (sse, http, streamable-http, remote) and
// the shape itself (an endpoint with no command IS a network destination, even
// if the type token were missing or unfamiliar). A record that publishes no
// runtime declares nothing, so it yields false instead of a default.
func declaresRemoteTransport(rec *domain.VersionRecord) bool {
	if rec == nil {
		return false
	}
	for _, comp := range rec.Components {
		rt := comp.Runtime
		if rt == nil {
			continue
		}
		switch strings.ToLower(strings.TrimSpace(rt.Type)) {
		case "sse", "http", "streamable-http", "remote":
			return true
		}
		// Endpoint-only: the launch line is a URL, so the install necessarily
		// involves outbound traffic whatever the catalog chose to call it. A
		// descriptor that also carries a command is the stdio-wins case and
		// declares nothing extra.
		if strings.TrimSpace(rt.Endpoint) != "" && strings.TrimSpace(rt.Command) == "" {
			return true
		}
	}
	return false
}

// planEffects derives the plan's effect list from what the listing, its
// published runtime and the install scope actually say:
//
//	kind mcp    -> package.install, host.config.write when this scope has at
//	               least one target host, network.outbound when the published
//	               runtime is a remote one (sse/http/streamable-http/remote,
//	               or an endpoint with no command);
//	kind skill  -> package.install, filesystem.write for the skill files it
//	               lays down;
//	anything else -> package.install only: the catalog publishes no artifact
//	               for it yet, so naming further effects would be speculation.
//
// Every name is a canonical policy effect (policy.ValidEffects), so a plan's
// effects are the same vocabulary the engine evaluates. Where an effect lands
// (which host config, which directory) is recorded structurally in hostChanges,
// not encoded into the effect name.
//
// network.outbound here is the CONSENT DOCUMENT (what the approver sees). The
// policy engine's input deliberately does not carry a targeted
// network.outbound for an endpoint — see authorizeMCPInstallPolicy and
// B1 research §2.6 Decision 6: policy invariant 3 would deny a loopback or
// unparseable target unconditionally, with no way for the user to consent.
func planEffects(listing *domain.Listing, rec *domain.VersionRecord, targetHosts []string) []string {
	effects := []string{string(policy.EffectPackageInstall)}
	if listing == nil {
		return effects
	}
	switch listing.Kind {
	case domain.KindMCP:
		if len(targetHosts) > 0 {
			effects = append(effects, string(policy.EffectHostConfig))
		}
		if declaresRemoteTransport(rec) {
			effects = append(effects, string(policy.EffectNetworkOutbound))
		}
	case domain.KindSkill:
		effects = append(effects, string(policy.EffectFilesystemWrite))
	}
	return effects
}

// hostChangesFor lists the config files this install will write, one entry
// per target host of the scope. Nothing else is filled in: ConfigPath is
// resolved through the adapter that will do the writing, Action is the
// documented `register_command` for an MCP server entry, and EntryKey is the
// name the server is stored under — which is derivable from the listing, and
// left empty (rather than dropped or guessed) if the listing has no usable
// name. MCP plans also seal the runtime and install options into each host
// change's ValueJSON.
func hostChangesFor(ctx context.Context, listing *domain.Listing, scope domain.InstallScope, projectRoot string, targetHosts []string, binding *mcpInstallBinding) []domain.HostChange {
	if listing == nil || listing.Kind != domain.KindMCP || len(targetHosts) == 0 {
		return nil
	}
	entryKey := ""
	if name, err := serverEntryNameFor(listing); err == nil {
		entryKey = name
	}
	changes := make([]domain.HostChange, 0, len(targetHosts))
	for _, hostID := range targetHosts {
		configPath := ""
		if adapter, aerr := host.GetAdapter(hostID); aerr == nil {
			if scope == domain.ScopeProject && projectRoot != "" {
				if p, ok := host.ProjectConfigPathFor(adapter, projectRoot); ok {
					configPath = p
				}
			} else if p, derr := adapter.DetectConfig(ctx, scope); derr == nil {
				configPath = p
			}
		}
		changes = append(changes, domain.HostChange{
			HostID:     hostID,
			ConfigPath: configPath,
			Action:     "register_command",
			EntryKey:   entryKey,
			ValueJSON:  mcpInstallPlanValueJSON(binding),
		})
	}
	return changes
}

// requestedAccessFor carries a version record's own declarations into the
// plan's requested-access buckets, so the consent document shows what the
// package asked for. No wired source declares permissions today (the dataset
// generator deliberately writes an empty list — see internal/catalogbuild/
// dataset.go), so this returns nil for every current row; it exists so a
// declaration that does appear is surfaced rather than silently dropped.
//
// A declaration is filed by its declared type against the three buckets the
// plan document has, and the recorded value is the declaration's own resource
// (its target, or its type when it names none) — the bucket is only a
// grouping, and no string here is composed by this function. Tool-typed
// requirements are requested tools in the same sense.
func requestedAccessFor(rec *domain.VersionRecord) *domain.RequestedAccess {
	if rec == nil {
		return nil
	}
	var out domain.RequestedAccess
	add := func(kind, resource string) {
		switch strings.ToLower(strings.TrimSpace(kind)) {
		case "fs", "file", "filesystem", "path":
			out.Paths = append(out.Paths, resource)
		case "net", "network", "host", "url", "endpoint":
			out.Hosts = append(out.Hosts, resource)
		default:
			out.Tools = append(out.Tools, resource)
		}
	}
	for _, perm := range rec.PermissionsDeclared {
		resource := strings.TrimSpace(perm.Target)
		if resource == "" {
			resource = strings.TrimSpace(perm.Type)
		}
		if resource == "" {
			continue // a declaration naming neither a type nor a target says nothing
		}
		add(perm.Type, resource)
	}
	for _, req := range rec.Requirements {
		if !strings.EqualFold(strings.TrimSpace(req.Type), "tool") {
			continue // runtimes and env vars are prerequisites, not access
		}
		if name := strings.TrimSpace(req.Name); name != "" {
			out.Tools = append(out.Tools, name)
		}
	}
	if len(out.Tools)+len(out.Paths)+len(out.Hosts) == 0 {
		return nil
	}
	return &out
}

// installRPCError maps install engine failures onto the JSON-RPC codes the
// contract reserves for them. Nothing is collapsed into a generic success.
func installRPCError(err error) *ipc.RPCError {
	switch domain.ErrorCode(err) {
	case "LPSM-PLAN-STALE", "LPSM-PLAN-EXPIRED":
		return &ipc.RPCError{Code: ipc.CodePlanStale, Message: err.Error()}
	case "LPSM-POLICY-UNAUTHORIZED", "LPSM-POLICY-APPROVAL-CONSUMED", "LPSM-POLICY-APPROVAL-EXPIRED":
		return &ipc.RPCError{Code: ipc.CodeUnauthorized, Message: err.Error()}
	// A name collision is the caller's input being wrong, not an internal
	// failure: the request named something that already exists. An endpoint
	// the egress guard refuses, and --env on a remote entry, are the same
	// shape of mistake: the request asked for something LiteSPM will not do.
	// A partial install the caller never acknowledged is the same shape: the
	// request asked for something LiteSPM will not do without consent, and
	// the remedy is a flag the caller can send.
	case "LPSM-STATE-NOT-FOUND", "LPSM-DOMAIN-INVALID-ID", "LPSM-STATE-CONFLICT", "LPSM-NAME-CONFLICT", "LPSM-INSTALL-TARGET-UNAVAILABLE", "LPSM-NOT-INSTALLABLE",
		"LPSM-INSTALL-PARTIAL",
		"LPSM-ARTIFACT-UNAVAILABLE",
		"LPSM-EGRESS-BLOCKED", "LPSM-REMOTE-ENV-REFUSED":
		return &ipc.RPCError{Code: ipc.CodeInvalidParams, Message: err.Error()}
	default:
		return &ipc.RPCError{Code: ipc.CodeInternalError, Message: err.Error()}
	}
}

// acquireLock takes the daemon's single-instance lock (E7). Creation is atomic
// (internal/fslock publishes a complete lock file by hard link), a lock whose
// recorded pid is dead is reclaimed under a guard, and a live holder is
// refused with its pid.
func acquireLock(lockPath string) (*fslock.Lock, error) {
	l, err := fslock.TryAcquire(lockPath)
	if err != nil {
		var busy *fslock.BusyError
		if errors.As(err, &busy) && busy.PID > 0 {
			return nil, fmt.Errorf("active daemon process running with PID %d", busy.PID)
		}
		return nil, err
	}
	return l, nil
}

// releaseLock drops the lock only if this process still owns it; a lock that
// was reclaimed by another daemon is left untouched.
func releaseLock(l *fslock.Lock) {
	_ = l.Release()
}

// printDoctorReportTTY is the terminal rendering of the doctor report: the
// same checks, durations and recommendations as the plain report, with the
// status as a coloured mark instead of a bracketed word. The plain report
// above stays byte-for-byte what scripts and tests read.
func printDoctorReportTTY(out io.Writer, report *doctor.DoctorReport) {
	fmt.Fprintf(out, "\n%s\n\n", uiCompactHeader("health check"))
	width := uiWidth(out)
	for _, c := range report.Checks {
		mark := uiGreenS.Bold(true).Render("✓")
		switch c.Status {
		case doctor.StatusWarn:
			mark = uiYellowS.Bold(true).Render("!")
		case doctor.StatusFail:
			mark = uiRedS.Bold(true).Render("✗")
		}
		took := ""
		if c.DurationMs > 0 {
			took = uiDim.Render("  " + doctorDuration(c.DurationMs))
		}
		fmt.Fprintf(out, "%s %s%s\n", mark, uiFit(fmt.Sprintf("%-30s %s", c.Name, c.Message), width-12), took)
		if c.Recommendation != "" {
			fmt.Fprintf(out, "  %s\n", uiDim.Render(uiFit("→ "+c.Recommendation, width-4)))
		}
	}
	tone, headline := "ok", "All checks passed"
	if report.FailCount > 0 {
		tone, headline = "err", fmt.Sprintf("%d check%s failed", report.FailCount, plural(report.FailCount))
	} else if report.WarnCount > 0 {
		tone, headline = "warn", fmt.Sprintf("%d warning%s", report.WarnCount, plural(report.WarnCount))
	}
	fmt.Fprintln(out, uiCard(out, tone, headline, []string{
		uiKV("passed", fmt.Sprint(report.PassedCount)),
		uiKV("warnings", fmt.Sprint(report.WarnCount)),
		uiKV("failures", fmt.Sprint(report.FailCount)),
		uiKV("took", doctorDuration(report.DurationMs)),
	}, ""))
}
