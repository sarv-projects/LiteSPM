package main

// auto_update.go — the every-run update check.
//
// Every interactive LiteSPM run checks the release channel and, when a newer
// binary exists, verifies and installs it before the command runs. A short
// burst window stops a wizard from re-checking for each child process it
// spawns. It is deliberately narrow:
//
//   - it never opens the state database, the catalog, the skills ledger or any
//     agent configuration file;
//   - it writes only a session marker, a lock file and the binary itself;
//   - it is silent when there is nothing to do, so a command's output is not
//     decorated with update noise;
//   - it fails open: a network or verification problem never blocks the
//     command the person actually asked for.
//
// The check is deduplicated with a 30-second burst window so a wizard spawning
// `litespm skills add` cannot trigger a second download. LITESPM_NO_AUTO_UPDATE=1
// or CI=1 disables it.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/sarv-projects/litespm/internal/config"
	"github.com/sarv-projects/litespm/internal/update"
)

const (
	// autoUpdateBurstTTL is the only suppression window now that each run
	// checks. It exists for child processes, not for the next shell command.
	autoUpdateBurstTTL = 30 * time.Second
	autoUpdateLockTTL  = 10 * time.Minute
	autoUpdateTimeout  = 6 * time.Second
)

type autoUpdateMarker struct {
	Session   string    `json:"session"`
	CheckedAt time.Time `json:"checkedAt"`
	Version   string    `json:"version"`
}

type autoUpdateOptions struct {
	Version     string
	Args        []string
	Interactive bool
	SessionID   string
	CacheDir    string
	ExecPath    string
	Out         io.Writer

	Check    func(ctx context.Context, current string) (*update.UpdateStatus, *update.ReleaseInfo, error)
	Download func(ctx context.Context, rawURL string) ([]byte, error)
	Verify   func(ctx context.Context, info *update.ReleaseInfo, binName string, payload []byte) error
	Apply    func(ctx context.Context, payload []byte, checksum, target, stagingDir string) error

	Now func() time.Time
}

// maybeAutoUpdate is the production entry point. It is called once at startup
// for commands that may run in a terminal.
func maybeAutoUpdate(args []string) {
	if !autoUpdateCommandAllowed(args) {
		return
	}
	if !isTerminal(os.Stdin) || !isTerminal(os.Stdout) {
		return
	}
	cacheDir, err := os.UserCacheDir()
	if err != nil || strings.TrimSpace(cacheDir) == "" {
		return
	}
	cacheDir = filepath.Join(cacheDir, "litespm")
	paths, pathErr := config.ResolvePlatformPaths()
	if pathErr != nil {
		return
	}
	execPath, execErr := os.Executable()
	if execErr != nil {
		return
	}

	u := update.NewUpdater(update.DefaultReleaseManifestURL)
	_, _ = runAutoUpdate(context.Background(), autoUpdateOptions{
		Version:     Version,
		Args:        args,
		Interactive: true,
		SessionID:   autoUpdateSessionID(),
		CacheDir:    cacheDir,
		ExecPath:    execPath,
		Out:         os.Stderr,
		Check: func(checkCtx context.Context, current string) (*update.UpdateStatus, *update.ReleaseInfo, error) {
			ctx, cancel := context.WithTimeout(checkCtx, autoUpdateTimeout)
			defer cancel()
			return u.CheckForUpdate(ctx, current)
		},
		Download: func(downloadCtx context.Context, rawURL string) ([]byte, error) {
			ctx, cancel := context.WithTimeout(downloadCtx, selfUpdateDownloadTimeout)
			defer cancel()
			return downloadUpdatePayload(ctx, nil, rawURL, int64(defaultUpdateDownloadLimit))
		},
		Verify: func(verifyCtx context.Context, info *update.ReleaseInfo, binName string, payload []byte) error {
			return verifyDownloadedUpdate(verifyCtx, u, info, binName, payload, paths.StagingPath())
		},
		Apply: func(applyCtx context.Context, payload []byte, checksum, target, stagingDir string) error {
			return u.ApplyUpdate(applyCtx, payload, checksum, target, stagingDir)
		},
		Now: time.Now,
	})
}

func autoUpdateCommandAllowed(args []string) bool {
	if len(args) == 0 {
		return true
	}
	for _, arg := range args {
		if arg == "--json" || arg == "--help" || arg == "-h" {
			return false
		}
	}
	command := args[0]
	switch command {
	case "bridge", "daemon", "version", "--version", "-v", "self-update", "update", "uninstall", "help", "--help", "-h", "inventory":
		return false
	case "marketplace", "market":
		if len(args) > 1 && args[1] == "rows" {
			return false
		}
	case "skills":
		if len(args) > 1 && args[1] == "use" {
			return false
		}
	}
	return true
}

// autoUpdateSessionID identifies the shell session for the marker record. An
// explicit override wins, then the parent process. It is informational only:
// the burst window, not this id, is what keeps a burst of commands to one
// check, so a long-lived shell still checks again after the window passes.
func autoUpdateSessionID() string {
	if id := strings.TrimSpace(os.Getenv("LITESPM_SESSION_ID")); id != "" {
		return id
	}
	if id := strings.TrimSpace(os.Getenv("WT_SESSION")); id != "" {
		return "wt:" + id
	}
	if id := strings.TrimSpace(os.Getenv("TERM_SESSION_ID")); id != "" {
		return "term:" + id
	}
	if id := strings.TrimSpace(os.Getenv("TMUX_PANE")); id != "" {
		return "tmux:" + id
	}
	return fmt.Sprintf("ppid:%d", os.Getppid())
}

func autoUpdateDisabledByEnv() bool {
	if truthyEnv("LITESPM_NO_AUTO_UPDATE") {
		return true
	}
	if truthyEnv("CI") {
		return true
	}
	return false
}

func truthyEnv(name string) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(name))) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}

// runAutoUpdate performs the check and returns whether a replacement was
// installed. All side effects are confined to CacheDir and the binary.
func runAutoUpdate(ctx context.Context, opts autoUpdateOptions) (bool, error) {
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if opts.Out == nil {
		opts.Out = io.Discard
	}
	if opts.SessionID == "" {
		opts.SessionID = autoUpdateSessionID()
	}
	if opts.CacheDir == "" {
		return false, errors.New("auto-update cache directory is empty")
	}
	if opts.Check == nil {
		return false, errors.New("auto-update has no check function")
	}
	if autoUpdateDisabledByEnv() || !opts.Interactive {
		return false, nil
	}
	// A source build is not a release. Updating "dev" would replace the
	// developer's binary with a release they did not ask for.
	if strings.TrimSpace(opts.Version) == "" || opts.Version == "dev" {
		return false, nil
	}

	if err := os.MkdirAll(opts.CacheDir, 0o700); err != nil {
		return false, nil
	}
	markerPath := filepath.Join(opts.CacheDir, "update-session.json")
	now := opts.Now()
	if marker, ok := readAutoUpdateMarker(markerPath); ok {
		if now.Sub(marker.CheckedAt) >= 0 && now.Sub(marker.CheckedAt) < autoUpdateBurstTTL {
			return false, nil
		}
	}

	unlock, ok := lockAutoUpdate(opts.CacheDir, now)
	if !ok {
		return false, nil
	}
	defer unlock()

	// Re-check after taking the lock: another process may have finished while
	// this one waited.
	if marker, ok := readAutoUpdateMarker(markerPath); ok {
		if now.Sub(marker.CheckedAt) >= 0 && now.Sub(marker.CheckedAt) < autoUpdateBurstTTL {
			return false, nil
		}
	}

	status, info, err := opts.Check(ctx, opts.Version)
	if err != nil || status == nil || !status.UpdateAvailable || info == nil {
		// Record the attempt either way. Otherwise a broken network would
		// make every command in the session wait for the same timeout.
		writeAutoUpdateMarker(markerPath, autoUpdateMarker{
			Session:   opts.SessionID,
			CheckedAt: now,
			Version:   opts.Version,
		})
		if err != nil && truthyEnv("LITESPM_DEBUG_UPDATE") {
			fmt.Fprintf(opts.Out, "Update check skipped: %v\n", err)
		}
		return false, nil
	}

	binName := update.TargetBinaryName()
	downloadURL, checksum, err := releaseDownloadTarget(info, binName)
	if err != nil {
		writeAutoUpdateMarker(markerPath, autoUpdateMarker{Session: opts.SessionID, CheckedAt: now, Version: opts.Version})
		if truthyEnv("LITESPM_DEBUG_UPDATE") {
			fmt.Fprintf(opts.Out, "Update %s skipped: %v\n", info.Version, err)
		}
		return false, nil
	}

	fmt.Fprintf(opts.Out, "%s LiteSPM %s → %s\n", uiAccentS.Render("◆"), opts.Version, status.LatestVersion)
	fmt.Fprintf(opts.Out, "%s  downloading and verifying the release\n", uiDim.Render("│"))
	payload, err := opts.Download(ctx, downloadURL)
	if err != nil {
		fmt.Fprintf(opts.Out, "%s  update skipped: %v\n", uiYellowS.Render("▲"), err)
		writeAutoUpdateMarker(markerPath, autoUpdateMarker{Session: opts.SessionID, CheckedAt: now, Version: opts.Version})
		return false, nil
	}
	if opts.Verify != nil {
		if err := opts.Verify(ctx, info, binName, payload); err != nil {
			fmt.Fprintf(opts.Out, "%s  update skipped: %v\n", uiRedS.Render("■"), err)
			writeAutoUpdateMarker(markerPath, autoUpdateMarker{Session: opts.SessionID, CheckedAt: now, Version: opts.Version})
			return false, nil
		}
	}
	if opts.Apply == nil {
		return false, errors.New("auto-update has no apply function")
	}
	if err := opts.Apply(ctx, payload, checksum, opts.ExecPath, opts.CacheDir); err != nil {
		fmt.Fprintf(opts.Out, "%s  update skipped: %v\n", uiYellowS.Render("▲"), err)
		writeAutoUpdateMarker(markerPath, autoUpdateMarker{Session: opts.SessionID, CheckedAt: now, Version: opts.Version})
		return false, nil
	}
	writeAutoUpdateMarker(markerPath, autoUpdateMarker{
		Session:   opts.SessionID,
		CheckedAt: now,
		Version:   status.LatestVersion,
	})
	fmt.Fprintf(opts.Out, "%s  LiteSPM updated to %s  ·  the next command uses it\n", uiGreenS.Render("◇"), status.LatestVersion)
	return true, nil
}

func readAutoUpdateMarker(path string) (autoUpdateMarker, bool) {
	data, err := os.ReadFile(path)
	if err != nil {
		return autoUpdateMarker{}, false
	}
	var marker autoUpdateMarker
	if err := json.Unmarshal(data, &marker); err != nil {
		return autoUpdateMarker{}, false
	}
	if marker.CheckedAt.IsZero() {
		return autoUpdateMarker{}, false
	}
	return marker, true
}

func writeAutoUpdateMarker(path string, marker autoUpdateMarker) {
	data, err := json.Marshal(marker)
	if err != nil {
		return
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return
	}
	tmp, err := os.CreateTemp(dir, filepath.Base(path)+".tmp-*")
	if err != nil {
		return
	}
	tmpPath := tmp.Name()
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return
	}
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
	}
}

// lockAutoUpdate takes an exclusive lock so two terminals starting at once do
// not both download the same release. A stale lock (crash, killed process) is
// removed after autoUpdateLockTTL.
func lockAutoUpdate(dir string, now time.Time) (func(), bool) {
	path := filepath.Join(dir, "update-session.lock")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		if !os.IsExist(err) {
			return func() {}, false
		}
		reclaim := path + ".reclaim"
		rf, rerr := os.OpenFile(reclaim, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if rerr != nil {
			return func() {}, false
		}
		_ = rf.Close()
		info, serr := os.Stat(path)
		if serr == nil && now.Sub(info.ModTime()) >= autoUpdateLockTTL {
			_ = os.Remove(path)
			f, err = os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		}
		_ = os.Remove(reclaim)
		if err != nil {
			return func() {}, false
		}
	}
	_, _ = fmt.Fprintf(f, "%d\n%s\n", os.Getpid(), now.Format(time.RFC3339))
	_ = f.Close()
	return func() { _ = os.Remove(path) }, true
}
