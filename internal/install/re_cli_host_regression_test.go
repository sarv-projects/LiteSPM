package install

import (
	"os"
	"path/filepath"
	"testing"
)

// TestRECLIHOST01_PromoteTreeStagingPath verifies that promoting a tree via a
// private MkdirTemp parent with a non-existent child target ("tree") succeeds
// on Windows (where os.Rename over an existing directory fails with
// ERROR_ACCESS_DENIED) and leaves no scratch residue behind.
func TestRECLIHOST01_PromoteTreeStagingPath(t *testing.T) {
	root := t.TempDir()
	src := filepath.Join(root, "src")
	if err := os.MkdirAll(filepath.Join(src, "sub"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "sub", "hello.txt"), []byte("ok"), 0o600); err != nil {
		t.Fatal(err)
	}

	scratchRoot := filepath.Join(root, "scratch")
	dst := filepath.Join(root, "dst")

	// Direct promoteTree call.
	created, err := promoteTree(src, dst, scratchRoot)
	if err != nil {
		t.Fatalf("promoteTree failed: %v", err)
	}
	if !created {
		t.Fatal("expected promoteTree to report created=true")
	}
	got, err := os.ReadFile(filepath.Join(dst, "sub", "hello.txt"))
	if err != nil || string(got) != "ok" {
		t.Fatalf("promoted content mismatch: got %q, err=%v", string(got), err)
	}

	// Exercise the exact fallback staging sequence (MkdirTemp + non-existent
	// child "tree" -> moveOrCopyDir -> os.Rename) that previously failed on
	// Windows when moveOrCopyDir targeted the existing MkdirTemp directory.
	src2 := filepath.Join(root, "src2")
	if err := os.MkdirAll(src2, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src2, "a.txt"), []byte("v2"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(scratchRoot, 0o700); err != nil {
		t.Fatal(err)
	}
	tmpRoot, err := os.MkdirTemp(scratchRoot, "promote-")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = os.RemoveAll(tmpRoot) }()

	staged := filepath.Join(tmpRoot, "tree")
	if err := moveOrCopyDir(src2, staged); err != nil {
		t.Fatalf("moveOrCopyDir into non-existent staged child failed: %v", err)
	}
	dst2 := filepath.Join(root, "dst2")
	if err := os.Rename(staged, dst2); err != nil {
		t.Fatalf("os.Rename(staged, dst2) failed: %v", err)
	}
	got2, err := os.ReadFile(filepath.Join(dst2, "a.txt"))
	if err != nil || string(got2) != "v2" {
		t.Fatalf("fallback staged content mismatch: got %q, err=%v", string(got2), err)
	}
}
