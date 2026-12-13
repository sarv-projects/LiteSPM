package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"sort"
	"strconv"
	"strings"

	"github.com/sarv-projects/litespm/internal/catalog"
	"github.com/sarv-projects/litespm/internal/config"
	"github.com/sarv-projects/litespm/internal/discover"
	"github.com/sarv-projects/litespm/internal/domain"
	"github.com/sarv-projects/litespm/internal/host"
	"github.com/sarv-projects/litespm/internal/state"
)

// capabilitiesUsage documents the subcommands inline: this is a new surface and
// its failure modes (nothing discovered yet, a server that will not start) are
// things a user will hit on the first try.
const capabilitiesUsage = `Usage: litespm capabilities <command> [flags]

Commands:
  list        List the tools discovered from installed MCP servers
  search      Search discovered tools by name or description
  describe    Show one discovered tool's input schema and the command behind it
  refresh     Re-probe installed MCP servers and update their tool lists

Flags:
  --host <id>   For refresh only, probe this host (repeatable; default: configured hosts)
  --capability <id>   For describe, the capability to show
  --limit <n>   For list/search, maximum rows to print (default 50)`

// runCapabilities dispatches the `litespm capabilities` commands.
func runCapabilities(args []string) {
	if len(args) == 0 {
		fmt.Println(capabilitiesUsage)
		os.Exit(2)
	}
	command := args[0]
	rest := args[1:]
	if command == "-h" || command == "--help" || hasFlag(rest, "-h") || hasFlag(rest, "--help") {
		fmt.Println(capabilitiesUsage)
		return
	}

	hosts, limit, capabilityID, query, limitSet, err := parseCapabilityFlags(rest)
	if err != nil {
		fmt.Fprintf(os.Stderr, "%v\n\n%s\n", err, capabilitiesUsage)
		os.Exit(2)
	}
	if err := validateCapabilityCommand(command, hosts, capabilityID, query, limitSet); err != nil {
		fmt.Fprintf(os.Stderr, "%v\n\n%s\n", err, capabilitiesUsage)
		os.Exit(2)
	}

	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to resolve platform paths: %v\n", err)
		os.Exit(1)
	}
	db, err := state.Open(paths.StateDBPath())
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to open state database: %v\n", err)
		os.Exit(1)
	}
	defer db.Close()

	ctx := context.Background()
	switch command {
	case "refresh":
		client, cerr := newCatalogClient(paths)
		if cerr != nil {
			fmt.Fprintf(os.Stderr, "Failed to open the catalog index: %v\n", cerr)
			fmt.Fprintln(os.Stderr, "Run 'litespm catalog sync' first.")
			os.Exit(1)
		}
		refreshCapabilities(ctx, db, client, hosts)
	case "list", "search":
		listCapabilities(ctx, db, query, limit)
	case "describe":
		if capabilityID == "" {
			fmt.Fprintf(os.Stderr, "describe needs --capability <id>\n\n%s\n", capabilitiesUsage)
			os.Exit(2)
		}
		describeCapability(ctx, db, capabilityID)
	case "help", "--help", "-h":
		fmt.Println(capabilitiesUsage)
	default:
		fmt.Fprintf(os.Stderr, "Unknown command %q\n\n%s\n", command, capabilitiesUsage)
		os.Exit(2)
	}
}

func parseCapabilityFlags(args []string) (hosts []string, limit int, capabilityID, query string, limitSet bool, err error) {
	limit = 50
	var positionals []string
	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "--host":
			if i+1 >= len(args) {
				return nil, 0, "", "", false, fmt.Errorf("flag --host requires a value")
			}
			i++
			if strings.TrimSpace(args[i]) == "" || strings.HasPrefix(args[i], "-") {
				return nil, 0, "", "", false, fmt.Errorf("flag --host requires a host id")
			}
			hosts = append(hosts, args[i])
		case "--capability":
			if i+1 >= len(args) {
				return nil, 0, "", "", false, fmt.Errorf("flag --capability requires a value")
			}
			i++
			capabilityID = args[i]
		case "--limit":
			if i+1 >= len(args) {
				return nil, 0, "", "", false, fmt.Errorf("flag --limit requires a value")
			}
			i++
			parsed, scanErr := strconv.Atoi(args[i])
			if scanErr != nil || parsed <= 0 {
				return nil, 0, "", "", false, fmt.Errorf("--limit must be a positive number")
			}
			limit = parsed
			limitSet = true
		default:
			if strings.HasPrefix(args[i], "-") {
				return nil, 0, "", "", false, fmt.Errorf("unknown flag %q", args[i])
			}
			positionals = append(positionals, args[i])
		}
	}
	if len(positionals) > 1 {
		return nil, 0, "", "", false, fmt.Errorf("unexpected argument %q", positionals[1])
	}
	if len(positionals) == 1 {
		query = positionals[0]
	}
	return hosts, limit, capabilityID, query, limitSet, nil
}

func validateCapabilityCommand(command string, hosts []string, capabilityID, query string, limitSet bool) error {
	if len(hosts) > 0 && command != "refresh" {
		return fmt.Errorf("--host is only supported by capabilities refresh")
	}
	if limitSet && command != "list" && command != "search" {
		return fmt.Errorf("--limit is only supported by capabilities list and search")
	}
	switch command {
	case "search":
		if query == "" {
			return fmt.Errorf("search needs a query")
		}
		if capabilityID != "" {
			return fmt.Errorf("--capability is only supported by capabilities describe")
		}
	case "list", "refresh", "help":
		if query != "" || capabilityID != "" {
			return fmt.Errorf("unexpected positional argument or flag for capabilities %s", command)
		}
	case "describe":
		if query != "" {
			return fmt.Errorf("unexpected argument %q", query)
		}
		if capabilityID == "" {
			return fmt.Errorf("describe needs --capability <id>")
		}
	default:
		// The dispatcher reports the unknown subcommand with its usage.
	}
	return nil
}

// installedMCPServers resolves every configured host's registered servers into
// probe specs, pairing each with the install record it belongs to.
func installedMCPServers(ctx context.Context, db *state.DB, client *catalog.Client, hosts []string) ([]discover.ProviderSpec, error) {
	if len(hosts) == 0 {
		hosts = host.RegisteredBridgeHosts(ctx, domain.ScopeUser)
	}
	if len(hosts) == 0 {
		return nil, domain.ErrInstallTargetUnavailable(
			"no agent host has a verified LiteSPM bridge entry; run 'litespm host setup <host-id>' first, " +
				"or pass --host to name one explicitly")
	}

	// A host config entry carries only a NAME, because that is all the host
	// schemas allow — so the entry is matched back to its install by recomputing
	// the same normalized name the installer derived from the listing. Recomputing
	// from the same listing is reproducible; guessing from the install id alone
	// would not be, because a listing's name and its id's last segment differ.
	//
	// BOTH scopes are read. A project-scope install (`litespm install <id>
	// --workspace <dir>`) writes into that project's config file, and reading
	// only the user scope left those servers unprobed and unrecorded — a
	// capability the user installed that LiteSPM then claimed it could not
	// find.
	type installRef struct {
		installID   string
		scope       domain.InstallScope
		projectRoot string
	}
	type entryScopeKey struct {
		scope       domain.InstallScope
		projectRoot string
		entryName   string
	}
	normRoot := func(s domain.InstallScope, root string) string {
		if s != domain.ScopeProject || root == "" {
			return ""
		}
		return normPathKey(root)
	}
	byEntryName := map[entryScopeKey]installRef{}
	for _, scope := range []domain.InstallScope{domain.ScopeUser, domain.ScopeProject} {
		installs, lerr := db.ListInstalls(ctx, scope, "")
		if lerr != nil {
			return nil, lerr
		}
		for _, rec := range installs {
			if rec.Status != domain.InstallActive {
				continue
			}
			var names []string
			if listing, lerr2 := client.GetListing(rec.ListingID); lerr2 == nil {
				if listing.Kind != domain.KindMCP {
					continue
				}
				if name, nerr := serverEntryNameFor(listing); nerr == nil {
					names = append(names, name)
				}
			} else if rec.Kind == domain.KindMCP {
				// Adopted/copied MCP servers are not in the catalog index; fall
				// back to their recorded component names on the install record.
				if comps, cerr := db.ListInstallComponents(ctx, rec.InstallID); cerr == nil {
					for _, comp := range comps {
						if comp.Kind == domain.ComponentMCPProvider && comp.ComponentName != "" {
							names = append(names, comp.ComponentName)
						}
					}
				}
			} else {
				continue
			}
			for _, name := range names {
				key := entryScopeKey{scope: rec.Scope, projectRoot: normRoot(rec.Scope, rec.ProjectRoot), entryName: name}
				if _, seen := byEntryName[key]; seen {
					continue
				}
				byEntryName[key] = installRef{installID: rec.InstallID, scope: rec.Scope, projectRoot: rec.ProjectRoot}
			}
		}
	}

	var specs []discover.ProviderSpec
	for _, hostID := range hosts {
		// Read each scope's config for this host: the user-scope file, and
		// the project-scope file of every project that has an install here.
		type hostScope struct {
			scope       domain.InstallScope
			projectRoot string
		}
		scopes := []hostScope{{scope: domain.ScopeUser}}
		seenScopes := map[hostScope]bool{{scope: domain.ScopeUser}: true}
		for _, ref := range byEntryName {
			if ref.scope == domain.ScopeProject && ref.projectRoot != "" {
				dedupKey := hostScope{scope: domain.ScopeProject, projectRoot: normRoot(ref.scope, ref.projectRoot)}
				if !seenScopes[dedupKey] {
					seenScopes[dedupKey] = true
					scopes = append(scopes, hostScope{scope: domain.ScopeProject, projectRoot: ref.projectRoot})
				}
			}
		}
		for _, hs := range scopes {
			entries, listErr := host.ListServerEntriesWithValues(ctx, hostID, hs.scope, hs.projectRoot)
			if listErr != nil {
				fmt.Fprintf(os.Stderr, "  %s: %v\n", hostID, listErr)
				continue
			}
			for _, entry := range entries {
				ref, known := byEntryName[entryScopeKey{
					scope:       hs.scope,
					projectRoot: normRoot(hs.scope, hs.projectRoot),
					entryName:   entry.Name,
				}]
				if !known {
					// Not installed by LiteSPM (a server the user configured by hand):
					// not ours to probe, record, or later invoke.
					continue
				}
				spec := discover.ProviderSpec{
					InstallID:     ref.installID,
					ComponentName: entry.Name,
					Command:       entry.Command,
					Args:          entry.Args,
					Env:           entry.Env,
					HostID:        hostID,
					Transport:     entry.Transport,
				}
				if endpoint := strings.TrimSpace(entry.Endpoint); endpoint != "" {
					// A remote (URL) entry has no launch line: it dials this
					// endpoint. Its transport is normalized out of the host's own
					// discriminator ("http", "streamableHttp", "remote", "sse")
					// into the registry vocabulary discover speaks, so the probe
					// selects the right connector instead of reading a host
					// spelling as an unknown transport. Command/Args stay exactly
					// as read back: if a hand-edited config names both, discover
					// refuses it as the ambiguous record it is rather than
					// silently choosing one.
					spec.Endpoint = endpoint
					spec.Transport = host.RegistryRemoteTransport(entry.Transport)
				}
				specs = append(specs, spec)
			}
		}
	}
	if len(specs) == 0 {
		return nil, fmt.Errorf("no MCP servers installed by LiteSPM were found on the selected hosts; " +
			"install one with 'litespm install <mcp-id>' first")
	}
	sort.Slice(specs, func(i, j int) bool {
		if specs[i].ComponentName != specs[j].ComponentName {
			return specs[i].ComponentName < specs[j].ComponentName
		}
		return specs[i].InstallID < specs[j].InstallID
	})
	return specs, nil
}

func refreshCapabilities(ctx context.Context, db *state.DB, client *catalog.Client, hosts []string) {
	specs, err := installedMCPServers(ctx, db, client, hosts)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Capability refresh failed: %v\n", err)
		os.Exit(1)
	}
	total, failed := probeAll(ctx, db, specs, os.Stdout)
	fmt.Printf("\n✓ Discovered %d tools across %d servers", total, len(specs)-failed)
	if failed > 0 {
		fmt.Printf(" (%d server(s) could not be probed)", failed)
	}
	fmt.Println()
	if failed > 0 {
		os.Exit(1)
	}
}

// probeTarget names what the probe actually dials: the launch line for a stdio
// server, the endpoint (and the transport it will be dialled with) for a remote
// one. Printing spec.Command for a URL entry would print an empty target, so a
// failed probe would report that nothing failed.
func probeTarget(spec discover.ProviderSpec) string {
	if endpoint := strings.TrimSpace(spec.Endpoint); endpoint != "" {
		if transport := strings.TrimSpace(spec.Transport); transport != "" {
			return endpoint + " " + transport
		}
		return endpoint
	}
	return spec.Command + " " + strings.Join(spec.Args, " ")
}

// probeAll probes every spec, writing one "Probing …" line and one result line
// per server to out, and returns how many tools were found and how many
// servers could not be probed. One unstartable server must not abandon the
// others: the operator needs to know which of N servers is broken, not that N
// failed — the per-server error stays on that server's own line, and its rows
// are never written (discover records a provider only after a complete
// listing).
func probeAll(ctx context.Context, db *state.DB, specs []discover.ProviderSpec, out io.Writer) (total, failed int) {
	for _, spec := range specs {
		fmt.Fprintf(out, "Probing %s (%s)...\n", spec.ComponentName, probeTarget(spec))
		found, derr := discover.Discover(ctx, db, spec)
		if derr != nil {
			failed++
			fmt.Fprintf(out, "  ✗ %s: %v\n", spec.ComponentName, derr)
			continue
		}
		total += len(found.Capabilities)
		names := make([]string, 0, len(found.Capabilities))
		for _, c := range found.Capabilities {
			names = append(names, c.Name)
		}
		fmt.Fprintf(out, "  ✓ %d tools: %s\n", len(found.Capabilities), strings.Join(names, ", "))
	}
	return total, failed
}

func listCapabilities(ctx context.Context, db *state.DB, query string, limit int) {
	rows, err := db.ListCapabilities(ctx, "")
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to list capabilities: %v\n", err)
		os.Exit(1)
	}
	if len(rows) == 0 {
		fmt.Println("No tools discovered yet. Run 'litespm capabilities refresh'.")
		return
	}
	needle := strings.ToLower(strings.TrimSpace(query))
	shown := 0
	for _, row := range rows {
		if needle != "" &&
			!strings.Contains(strings.ToLower(row.Name), needle) &&
			!strings.Contains(strings.ToLower(row.Description), needle) {
			continue
		}
		if shown >= limit {
			break
		}
		shown++
		fmt.Printf("%s\n  %s\n  provider %s\n", row.CapabilityID, row.Description, row.ProviderID)
	}
	fmt.Printf("\n%d of %d discovered tools\n", shown, len(rows))
}

func describeCapability(ctx context.Context, db *state.DB, capabilityID string) {
	record, err := db.GetCapability(ctx, capabilityID)
	if err != nil {
		fmt.Fprintf(os.Stderr, "No discovered capability %q. Run 'litespm capabilities refresh'.\n", capabilityID)
		os.Exit(1)
	}
	provider, perr := db.GetProvider(ctx, record.ProviderID)
	if perr != nil {
		fmt.Fprintf(os.Stderr, "Provider %s is not registered: %v\n", record.ProviderID, perr)
		os.Exit(1)
	}
	fmt.Printf("Capability: %s\n", record.CapabilityID)
	fmt.Printf("  Name:        %s\n", record.Name)
	if record.Description != "" {
		fmt.Printf("  Description: %s\n", record.Description)
	}
	fmt.Printf("  Provider:    %s (%s)\n", record.ProviderID, provider.Transport)
	// A remote provider has no launch line: printing an empty command there
	// would show the operator nothing about which server this describes.
	if endpoint := strings.TrimSpace(provider.Endpoint); endpoint != "" {
		fmt.Printf("  Endpoint:    %s\n", endpoint)
	} else {
		fmt.Printf("  Command:     %s %s\n", provider.Command, provider.ArgsJSON)
	}
	fmt.Printf("  Fingerprint: %s\n", record.SchemaFingerprint)
	fmt.Printf("  Discovered:  %s\n\n", record.DiscoveredAt.Format("2006-01-02T15:04:05Z"))
	fmt.Printf("Input schema:\n%s\n", record.InputSchemaJSON)
	fmt.Printf("\nCall it with: litespm invoke %s --arguments '{\"...\":\"...\"}'\n", record.CapabilityID)
}

// runInvoke calls one discovered capability from the terminal. It is the same
// path the Bridge uses (`provider.invoke` -> discover.Invoke), so a capability
// cannot behave differently depending on who called it.
func runInvoke(args []string) {
	usage := "Usage: litespm invoke <capability-id> [--arguments '<json>']"
	if len(args) == 0 {
		fmt.Println(usage)
		os.Exit(2)
	}
	if args[0] == "--help" || args[0] == "-h" || hasFlag(args, "--help") || hasFlag(args, "-h") {
		runHelp([]string{"invoke"})
		return
	}
	var capabilityID string
	arguments := json.RawMessage("{}")
	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case arg == "--arguments" || arg == "-a":
			if i+1 >= len(args) {
				fmt.Fprintf(os.Stderr, "flag %s requires a value\n", arg)
				os.Exit(2)
			}
			i++
			if !json.Valid([]byte(args[i])) {
				fmt.Fprintf(os.Stderr, "--arguments must be valid JSON, got: %s\n", args[i])
				os.Exit(2)
			}
			arguments = json.RawMessage(args[i])
		case strings.HasPrefix(arg, "--arguments="):
			val := strings.TrimPrefix(arg, "--arguments=")
			if !json.Valid([]byte(val)) {
				fmt.Fprintf(os.Stderr, "--arguments must be valid JSON, got: %s\n", val)
				os.Exit(2)
			}
			arguments = json.RawMessage(val)
		case strings.HasPrefix(arg, "-a="):
			val := strings.TrimPrefix(arg, "-a=")
			if !json.Valid([]byte(val)) {
				fmt.Fprintf(os.Stderr, "--arguments must be valid JSON, got: %s\n", val)
				os.Exit(2)
			}
			arguments = json.RawMessage(val)
		case strings.HasPrefix(arg, "-"):
			fmt.Fprintf(os.Stderr, "Unknown flag %q\n\n%s\n", arg, usage)
			os.Exit(2)
		case capabilityID == "":
			capabilityID = arg
		default:
			fmt.Fprintf(os.Stderr, "Unknown argument %q\n\n%s\n", arg, usage)
			os.Exit(2)
		}
	}
	if capabilityID == "" {
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}

	paths, err := config.ResolvePlatformPaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to resolve platform paths: %v\n", err)
		os.Exit(1)
	}
	db, err := state.Open(paths.StateDBPath())
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to open state database: %v\n", err)
		os.Exit(1)
	}
	defer db.Close()

	ctx := context.Background()
	// The same policy gate as the daemon's provider.invoke (ARCH/15): without
	// an engine discover.Invoke refuses every effectful invocation, so the CLI
	// builds one from configuration and the user's rules. Failing to load the
	// engine is a refusal, never a bypass.
	policyEngine, closePolicy, perr := openCLIPolicyEngine(paths.DataRoot)
	if perr != nil {
		fmt.Fprintf(os.Stderr, "Invoke refused: %v\n", perr)
		os.Exit(1)
	}
	defer closePolicy()
	result, err := discover.Invoke(ctx, db, capabilityID, arguments, discover.WithPolicy(policyEngine))
	if err != nil {
		fmt.Fprintf(os.Stderr, "Invoke failed: %v\n", err)
		os.Exit(1)
	}
	fmt.Print(result.Output)
	if !strings.HasSuffix(result.Output, "\n") {
		fmt.Println()
	}
	if result.IsError {
		os.Exit(1)
	}
}

// newCatalogClient opens the local catalog index against the configured registry.
func newCatalogClient(paths *config.PlatformPaths) (*catalog.Client, error) {
	cfg, _ := config.LoadCurrentConfig()
	registry := registryURLOf(cfg)
	client := catalog.NewClientWithTimeout(registry, paths.DataRoot, catalogTimeoutOf(cfg), nil)
	// The constructor already opened the cached release (the on-disk index,
	// or a verified full load); reloading here would parse ~100 MB again.
	if !client.Ready() {
		return nil, fmt.Errorf("the local catalog is empty; run 'litespm catalog sync'")
	}
	return client, nil
}
