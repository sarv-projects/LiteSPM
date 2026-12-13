//go:build windows

package secrets

import (
	"crypto/rand"
	"fmt"
	"os"
	"path/filepath"
	"unsafe"

	"github.com/sarv-projects/litespm/internal/domain"
	"github.com/sarv-projects/litespm/internal/fslock"
	"golang.org/x/sys/windows"
)

// readMasterKeyFile is the file-read half of the Windows keyring, swapped in
// tests. A non-nil error other than os.ErrNotExist means the key file exists
// but could not be read, and it must not be replaced — a replacement would
// silently make every stored secret undecryptable.
var readMasterKeyFile = os.ReadFile

func getOrGenerateWindowsMasterKey(vaultPath string) ([]byte, error) {
	keyFile := filepath.Join(filepath.Dir(vaultPath), "master.key")
	lock, err := fslock.Acquire(keyFile+".lock", fslock.Options{Timeout: vaultLockTimeout})
	if err != nil {
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to lock master key %s: %v", keyFile, err))
	}
	defer func() { _ = lock.Release() }()

	data, readErr := readMasterKeyFile(keyFile)
	switch {
	case readErr == nil:
		if len(data) == 0 {
			return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("master key file %s is empty; refusing to replace it", keyFile))
		}

		var inBlob windows.DataBlob
		inBlob.Size = uint32(len(data))
		inBlob.Data = &data[0]

		var outBlob windows.DataBlob
		err := windows.CryptUnprotectData(&inBlob, nil, nil, 0, nil, 0, &outBlob)
		if err != nil {
			return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to decrypt master key via Windows DPAPI: %v", err))
		}
		defer windows.LocalFree(windows.Handle(unsafe.Pointer(outBlob.Data)))

		key := make([]byte, outBlob.Size)
		copy(key, unsafe.Slice(outBlob.Data, outBlob.Size))
		if len(key) != 32 {
			return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("decrypted master key in %s is not 32 bytes; refusing to replace it", keyFile))
		}
		return key, nil
	case !os.IsNotExist(readErr):
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to read master key file %s: %v", keyFile, readErr))
	}

	// No key file yet: this is the only path that may mint one.
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, fmt.Errorf("failed to generate random key: %w", err)
	}

	var inBlob windows.DataBlob
	inBlob.Size = uint32(len(key))
	inBlob.Data = &key[0]

	desc, _ := windows.UTF16PtrFromString("LiteSPM Vault Master Key")
	var outBlob windows.DataBlob
	err = windows.CryptProtectData(&inBlob, desc, nil, 0, nil, 0, &outBlob)
	if err != nil {
		return nil, domain.ErrAuthVaultUnavailable(fmt.Sprintf("failed to protect master key via Windows DPAPI: %v", err))
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(outBlob.Data)))

	encryptedBytes := make([]byte, outBlob.Size)
	copy(encryptedBytes, unsafe.Slice(outBlob.Data, outBlob.Size))

	keyDir := filepath.Dir(keyFile)
	if err := os.MkdirAll(keyDir, 0700); err != nil {
		return nil, fmt.Errorf("failed to create directory for master key: %w", err)
	}

	tmpFile, err := os.CreateTemp(keyDir, "master.key.*.tmp")
	if err != nil {
		return nil, fmt.Errorf("failed to create temporary master key file: %w", err)
	}
	tmpPath := tmpFile.Name()
	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = os.Remove(tmpPath)
		}
	}()

	_ = tmpFile.Chmod(0600)
	if _, err := tmpFile.Write(encryptedBytes); err != nil {
		_ = tmpFile.Close()
		return nil, fmt.Errorf("failed to write temporary master key: %w", err)
	}
	if err := tmpFile.Sync(); err != nil {
		_ = tmpFile.Close()
		return nil, fmt.Errorf("failed to sync temporary master key: %w", err)
	}
	if err := tmpFile.Close(); err != nil {
		return nil, fmt.Errorf("failed to close temporary master key: %w", err)
	}
	if err := os.Rename(tmpPath, keyFile); err != nil {
		return nil, fmt.Errorf("failed to rename master key into place: %w", err)
	}
	cleanupTmp = false

	return key, nil
}

func newPlatformSecretStore() (SecretStore, error) {
	vaultPath := DefaultVaultPath()
	key, err := getOrGenerateWindowsMasterKey(vaultPath)
	if err != nil {
		return nil, err
	}
	return NewFileEncryptedSecretStoreWithKey(vaultPath, key)
}
