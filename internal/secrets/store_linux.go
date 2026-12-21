//go:build linux

package secrets

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/sarv-projects/litespm/internal/domain"
	"github.com/sarv-projects/litespm/internal/fslock"
)

const keyringCommandTimeout = 10 * time.Second

// errSecretServiceAbsent marks environments where FreeDesktop Secret Service
// is not installed or no graphical/D-Bus session is present (headless Linux,
// WSL without keyring, CI containers). Only this sentinel permits falling back
// to a 0600 local master key file; a reachable-but-locked keyring or transient
// D-Bus error must still abort without minting a replacement key.
var errSecretServiceAbsent = errors.New("secret service absent")

// keyringRead and keyringWrite are the two keyring operations, swapped in
// tests. keyringRead returning ("", nil) means the keyring answered and holds
// no key; any non-nil error other than errSecretServiceAbsent means the read
// failed (locked keyring, D-Bus failure) and the caller must abort rather than
// mint a replacement — a replacement would silently make every stored secret
// undecryptable.
var (
	keyringRead  = linuxKeyringRead
	keyringWrite = linuxKeyringWrite
)

// linuxKeyringRead looks the master key up in the FreeDesktop Secret Service.
//
// secret-tool is deliberately ambiguous between "no such item" and "the
// service could not be reached": both exit 1. It prints the underlying error
// to stderr when a GError occurs, and prints nothing on a miss (see
// secret-tool.c, secret_tool_action_lookup: `if (value == NULL) return 1;`),
// so exit status 1 with empty stderr is a miss and anything else is a failed
// read. Exit status 1 with stderr output is the D-Bus/locked-keyring case.
func linuxKeyringRead() (string, error) {
	if _, err := exec.LookPath("secret-tool"); err != nil {
		return "", fmt.Errorf("%w: FreeDesktop Secret Service (secret-tool) not available in PATH: %v", errSecretServiceAbsent, err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), keyringCommandTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "secret-tool", "lookup", "service", "litespm", "account", "master-key")
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) && exitErr.ExitCode() == 1 && stderr.Len() == 0 {
			return "", nil // no item stored: the keyring was reachable
		}
		stderrText := strings.TrimSpace(stderr.String())
		if isHeadlessNoSession(stderrText) {
			return "", fmt.Errorf("%w: headless Linux session without D-Bus Secret Service (stderr: %s)", errSecretServiceAbsent, stderrText)
		}
		return "", fmt.Errorf("secret-tool lookup failed: %w (stderr: %s)", err, stderrText)
	}
	return string(out), nil
}

func isHeadlessNoSession(stderrText string) bool {
	if os.Getenv("DBUS_SESSION_BUS_ADDRESS") != "" || os.Getenv("DISPLAY") != "" || os.Getenv("WAYLAND_DISPLAY") != "" {
		return false
	}
	lower := strings.ToLower(stderrText)
	return strings.Contains(lower, "cannot autolaunch d-bus") ||
		strings.Contains(lower, "failed to connect to socket") ||
		strings.Contains(lower, "unable to autolaunch")
}

func linuxKeyringWrite(hexKey string) error {
	ctx, cancel := context.WithTimeout(context.Background(), keyringCommandTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "secret-tool", "store", "--label=LiteSPM Vault Key", "service", "litespm", "account", "master-key")
	cmd.Stdin = strings.NewReader(hexKey)
	return cmd.Run()
}

// getOrGenerateHeadlessFileMasterKey provides a 0600 local master key file
// fallback inside the 0700 LiteSPM data directory when running on headless
// Linux without FreeDesktop Secret Service. It refuses to overwrite a corrupt
// key file or read a key file with group/world permissions.
func getOrGenerateHeadlessFileMasterKey(keyPath string) ([]byte, error) {
	dir := filepath.Dir(keyPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to create headless vault key directory: %v", err))
	}

	info, err := os.Lstat(keyPath)
	if err == nil {
		if info.Mode()&os.ModeSymlink != 0 {
			return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("headless vault master key %s is a symlink; refusing to read it", keyPath))
		}
		if info.Mode().Perm()&0o077 != 0 {
			return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("headless vault master key %s has unsafe permissions %o (want 0600)", keyPath, info.Mode().Perm()))
		}
		raw, readErr := os.ReadFile(keyPath)
		if readErr != nil {
			return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to read headless vault master key: %v", readErr))
		}
		key, decodeErr := hex.DecodeString(strings.TrimSpace(string(raw)))
		if decodeErr != nil || len(key) != 32 {
			return nil, domain.ErrAuthVaultUnavailable("headless vault master key is corrupt or not 32 bytes; refusing to replace it")
		}
		return key, nil
	}
	if !os.IsNotExist(err) {
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to stat headless vault master key: %v", err))
	}

	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, fmt.Errorf("failed to generate random headless vault key: %w", err)
	}

	f, err := os.CreateTemp(dir, ".master.key.*.tmp")
	if err != nil {
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to create temporary headless vault key: %v", err))
	}
	tmpPath := f.Name()
	if err := f.Chmod(0o600); err != nil {
		_ = f.Close()
		_ = os.Remove(tmpPath)
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to set headless vault key permissions: %v", err))
	}
	if _, err := f.WriteString(hex.EncodeToString(key) + "\n"); err != nil {
		_ = f.Close()
		_ = os.Remove(tmpPath)
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to write headless vault key: %v", err))
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		_ = os.Remove(tmpPath)
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to sync headless vault key: %v", err))
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to close headless vault key: %v", err))
	}
	if err := os.Rename(tmpPath, keyPath); err != nil {
		_ = os.Remove(tmpPath)
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to persist headless vault key: %v", err))
	}
	return key, nil
}

func getOrGenerateLinuxMasterKey() ([]byte, error) {
	vaultDir := filepath.Dir(DefaultVaultPath())
	lockPath := filepath.Join(vaultDir, "master.key.lock")
	lock, err := fslock.Acquire(lockPath, fslock.Options{Timeout: vaultLockTimeout})
	if err != nil {
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to lock master key initialization: %v", err))
	}
	defer func() { _ = lock.Release() }()

	stored, err := keyringRead()
	if err != nil {
		if errors.Is(err, errSecretServiceAbsent) {
			return getOrGenerateHeadlessFileMasterKey(filepath.Join(vaultDir, "master.key"))
		}
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to read vault master key from the keyring: %v", err))
	}

	if stored = strings.TrimSpace(stored); stored != "" {
		key, decodeErr := hex.DecodeString(stored)
		if decodeErr != nil || len(key) != 32 {
			return nil, domain.ErrAuthVaultUnavailable("stored vault master key is corrupt or not 32 bytes; refusing to replace it")
		}
		return key, nil
	}

	// The keyring is reachable and holds no key: refuse to silently mint a
	// replacement if a headless master.key file already exists on disk (that
	// would orphan secrets encrypted under the headless key).
	headlessPath := filepath.Join(vaultDir, "master.key")
	if _, statErr := os.Lstat(headlessPath); statErr == nil {
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("headless vault master key exists at %s while the desktop keyring is empty; refusing to mint a second key and orphan existing secrets", headlessPath))
	}
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, fmt.Errorf("failed to generate random vault key: %w", err)
	}

	if err := keyringWrite(hex.EncodeToString(key)); err != nil {
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to store vault master key via secret-tool: %v", err))
	}

	return key, nil
}

func newPlatformSecretStore() (SecretStore, error) {
	vaultPath := DefaultVaultPath()
	key, err := getOrGenerateLinuxMasterKey()
	if err != nil {
		return nil, err
	}
	return NewFileEncryptedSecretStoreWithKey(vaultPath, key)
}
