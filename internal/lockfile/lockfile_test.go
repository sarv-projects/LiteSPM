package lockfile

import (
	"strings"
	"testing"

	"github.com/sarv-projects/litespm/internal/manifest"
)

func testManifest(t *testing.T) *manifest.Manifest {
	t.Helper()
	m, err := manifest.Parse([]byte(`schemaVersion = 1
[project]
name = "acme"
defaultScope = "project"
[[requires]]
id = "mcp:builtin:mcp-registry:postgres"
constraint = ">=1.4 <2"
targets = ["claude-code"]
[[requires]]
id = "skill:builtin:agent-skills:review-pr"
constraint = "1.2.0"
[lock]
required = true
`))
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func stubResolver(id, constraint string) (LockedEntry, error) {
	_ = constraint
	return LockedEntry{
		ID:              id,
		Version:         "1.4.2",
		ArtifactType:    "oci",
		ArtifactLocator: "ghcr.io/example/postgres-mcp@sha256:abc",
		ArtifactSHA256:  "sha256:" + strings.Repeat("a", 64),
		TreeDigest:      "sha256:" + strings.Repeat("b", 64),
		Transport:       "stdio",
	}, nil
}

func TestFreezeDeterministic(t *testing.T) {
	m := testManifest(t)
	a, err := Freeze(m, stubResolver)
	if err != nil {
		t.Fatalf("Freeze: %v", err)
	}
	b, err := Freeze(m, stubResolver)
	if err != nil {
		t.Fatalf("Freeze: %v", err)
	}
	if a.LockDigest != b.LockDigest {
		t.Error("freeze is not deterministic")
	}
	if len(a.Entries) != 2 || a.Entries[0].ID > a.Entries[1].ID {
		t.Error("entries must be sorted by ID")
	}
	// Honesty defaults.
	for _, e := range a.Entries {
		if e.SignatureScheme != SchemeNone || e.SignatureResult != ResultUnavailable {
			t.Errorf("entry %s fabricates signature state: %s/%s", e.ID, e.SignatureScheme, e.SignatureResult)
		}
		if e.License == "" {
			t.Errorf("entry %s has empty license", e.ID)
		}
	}
}

func TestLockRoundTripAndVerify(t *testing.T) {
	m := testManifest(t)
	l, err := Freeze(m, stubResolver)
	if err != nil {
		t.Fatal(err)
	}
	path := t.TempDir() + "/litespm.lock"
	if err := l.WriteFile(path); err != nil {
		t.Fatal(err)
	}
	loaded, err := Load(path)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if err := loaded.CheckManifest(m); err != nil {
		t.Fatalf("CheckManifest: %v", err)
	}
	if _, ok := loaded.Lookup("mcp:builtin:mcp-registry:postgres"); !ok {
		t.Error("Lookup failed")
	}
}

func TestTamperDetected(t *testing.T) {
	m := testManifest(t)
	l, err := Freeze(m, stubResolver)
	if err != nil {
		t.Fatal(err)
	}
	l.Entries[0].Version = "9.9.9"
	if err := l.Verify(); err == nil {
		t.Error("expected LPSM-LOCK-DRIFT on tampered entry")
	} else if !strings.Contains(err.Error(), "LPSM-LOCK-DRIFT") {
		t.Errorf("wrong error code: %v", err)
	}
	// Stale manifest detection.
	m2 := testManifest(t)
	m2.Requires = append(m2.Requires, m2.Requires[0])
	l2, _ := Freeze(testManifest(t), stubResolver)
	if err := l2.CheckManifest(m2); err == nil {
		t.Error("expected drift when manifest changed")
	}
}

func TestNoTimestampsInLock(t *testing.T) {
	m := testManifest(t)
	l, _ := Freeze(m, stubResolver)
	out := l.MarshalCanonical()
	for _, bad := range []string{"2026", "CreatedAt", "createdAt", "Timestamp"} {
		if strings.Contains(out, bad) {
			t.Errorf("lock output leaks %q", bad)
		}
	}
}

func TestStripLockCommentEscapedQuotes(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want string
	}{
		{
			name: "escaped quote before hash inside string",
			in:   `publisherName = "Acme \"#1\" Corp" # trailing comment`,
			want: `publisherName = "Acme \"#1\" Corp" `,
		},
		{
			name: "escaped backslash before closing quote and comment",
			in:   `publisherName = "Acme\\" # trailing comment`,
			want: `publisherName = "Acme\\" `,
		},
		{
			name: "escaped backslash and escaped quote before hash",
			in:   `publisherName = "foo\\\"#bar" # real comment`,
			want: `publisherName = "foo\\\"#bar" `,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := stripLockComment(tc.in); got != tc.want {
				t.Errorf("stripLockComment(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestLockRoundTripEscapedQuoteAndHash(t *testing.T) {
	m := testManifest(t)
	resolver := func(id, constraint string) (LockedEntry, error) {
		in, err := stubResolver(id, constraint)
		if err != nil {
			return in, err
		}
		in.PublisherName = `Acme "#1" \ Lab`
		return in, nil
	}
	l, err := Freeze(m, resolver)
	if err != nil {
		t.Fatalf("Freeze: %v", err)
	}
	path := t.TempDir() + "/litespm.lock"
	if err := l.WriteFile(path); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	loaded, err := Load(path)
	if err != nil {
		t.Fatalf("Load (escaped quote + hash must not cause LPSM-LOCK-DRIFT): %v", err)
	}
	if loaded.Entries[0].PublisherName != `Acme "#1" \ Lab` {
		t.Errorf("PublisherName = %q, want %q", loaded.Entries[0].PublisherName, `Acme "#1" \ Lab`)
	}
}
