package host

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/sarv-projects/litespm/internal/domain"
)

// TestRECLIHOST02_MergeTOMLEntryStripsChildSubtables ensures mergeTOMLEntry
// removes child subtables like [mcp_servers.demo.env] when replacing
// [mcp_servers.demo], while keeping unrelated tables and their subtables intact.
func TestRECLIHOST02_MergeTOMLEntryStripsChildSubtables(t *testing.T) {
	orig := `[mcp_servers.demo]
command = "old-bin"
args = ["--old"]

[mcp_servers.demo.env]
OLD_KEY = "old-val"

[mcp_servers.other]
command = "keep-bin"

[mcp_servers.other.env]
KEEP_KEY = "keep-val"
`
	replacement := `[mcp_servers.demo]
command = "new-bin"
args = ["--new"]
`
	got, err := mergeTOMLEntry(orig, "[mcp_servers.demo]", replacement)
	if err != nil {
		t.Fatalf("mergeTOMLEntry failed: %v", err)
	}
	if strings.Contains(got, "[mcp_servers.demo.env]") || strings.Contains(got, "OLD_KEY") {
		t.Fatalf("stale child subtable survived mergeTOMLEntry:\n%s", got)
	}
	if !strings.Contains(got, `command = "new-bin"`) {
		t.Fatalf("replacement block missing:\n%s", got)
	}
	if !strings.Contains(got, "[mcp_servers.other]") || !strings.Contains(got, "[mcp_servers.other.env]") || !strings.Contains(got, "KEEP_KEY") {
		t.Fatalf("unrelated table/subtable was damaged:\n%s", got)
	}
}

// TestRECLIHOST03_DeleteObjectMemberCommentAboveLastMember verifies that
// removing an own-line last member with a comment directly above it also strips
// the preceding trailing comma so strict JSON parsers accept the result.
func TestRECLIHOST03_DeleteObjectMemberCommentAboveLastMember(t *testing.T) {
	orig := `{
  "mcpServers": {
    "keep": { "command": "keep" },
    // comment belonging to last member
    "litespm": { "command": "litespm" }
  }
}
`
	updated, removed, err := stripJSONEntryNamed(orig, []string{"mcpServers"}, "litespm")
	if err != nil {
		t.Fatalf("stripJSONEntryNamed failed: %v", err)
	}
	if !removed {
		t.Fatal("expected removed=true")
	}
	// Strip comments ONLY (do NOT strip trailing commas): strict JSON must parse.
	noComments := stripJSONComments(updated)
	var parsed map[string]any
	if err := json.Unmarshal([]byte(noComments), &parsed); err != nil {
		t.Fatalf("dangling trailing comma left behind; strict JSON failed to parse:\n%s\nerr: %v", updated, err)
	}
}

// TestRECLIHOST04_RemoveServerEntryRestoresLegacyOpenCodeInPlace verifies that
// restoring a prior entry in a legacy OpenCode `mcp.<name>` layout writes back
// to `mcp.<name>` instead of misplacing it under `mcp.servers.<name>`.
func TestRECLIHOST04_RemoveServerEntryRestoresLegacyOpenCodeInPlace(t *testing.T) {
	projectRoot := t.TempDir()
	backupDir := t.TempDir()
	cfgPath := filepath.Join(projectRoot, "opencode.json")

	// Current config has `demo` under legacy `mcp.demo` (not `mcp.servers.demo`).
	initial := `{
  "mcp": {
    "demo": {
      "type": "local",
      "command": ["new-cmd"]
    }
  }
}
`
	if err := os.WriteFile(cfgPath, []byte(initial), 0o600); err != nil {
		t.Fatal(err)
	}

	prior := `{"command":["old-cmd"],"type":"local"}`
	res, err := RemoveServerEntry(context.Background(), "opencode", "demo", domain.ScopeProject, projectRoot, backupDir, prior)
	if err != nil {
		t.Fatalf("RemoveServerEntry failed: %v", err)
	}
	if !res.Restored || !res.Removed {
		t.Fatalf("expected Restored=true and Removed=true, got %+v", res)
	}

	afterBytes, err := os.ReadFile(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	root, err := ParseJSONC(afterBytes)
	if err != nil {
		t.Fatalf("ParseJSONC failed: %v", err)
	}
	mcpMap, _ := root["mcp"].(map[string]any)
	if _, hasServers := mcpMap["servers"]; hasServers {
		t.Fatalf("restored entry was misplaced under mcp.servers:\n%s", string(afterBytes))
	}
	demoMap, ok := mcpMap["demo"].(map[string]any)
	if !ok {
		t.Fatalf("restored entry missing from legacy mcp.demo:\n%s", string(afterBytes))
	}
	cmdSlice, _ := demoMap["command"].([]any)
	if len(cmdSlice) != 1 || cmdSlice[0] != "old-cmd" {
		t.Fatalf("restored command mismatch: got %v in:\n%s", cmdSlice, string(afterBytes))
	}
}

// TestRECLIHOST_P2P3Regressions covers P2/P3 fixes: UTF-8 BOM, OpenCode
// "servers" listing, TOML header vs array literal, Codex key prefix, and
// string-aware dropDanglingCommaBeforeBrace.
func TestRECLIHOST_P2P3Regressions(t *testing.T) {
	// RE-CLI-HOST-07: UTF-8 BOM merge and strip.
	bomJSON := "\uFEFF{\"mcpServers\": {\"keep\": {\"command\": \"k\"}}}\n"
	merged, err := mergeJSONEntrySurgicalNamed(bomJSON, []string{"mcpServers"}, "demo", map[string]any{"command": "d"})
	if err != nil {
		t.Fatalf("RE-CLI-HOST-07 merge failed: %v", err)
	}
	if !strings.HasPrefix(merged, "\uFEFF") {
		t.Fatalf("RE-CLI-HOST-07 expected BOM preserved on merge")
	}
	stripped, removed, err := stripJSONEntryNamed(merged, []string{"mcpServers"}, "demo")
	if err != nil || !removed {
		t.Fatalf("RE-CLI-HOST-07 strip failed: removed=%v err=%v", removed, err)
	}
	if !strings.HasPrefix(stripped, "\uFEFF") {
		t.Fatalf("RE-CLI-HOST-07 expected BOM preserved on strip")
	}

	// RE-CLI-HOST-08: OpenCode "servers" container key not listed as server name.
	projDir := t.TempDir()
	ocCfg := filepath.Join(projDir, "opencode.json")
	if err := os.WriteFile(ocCfg, []byte(`{"mcp":{"servers":{"alpha":{"type":"local","command":["a"]}}}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	names, err := ListServerEntries(context.Background(), "opencode", domain.ScopeProject, projDir)
	if err != nil {
		t.Fatalf("RE-CLI-HOST-08 ListServerEntries failed: %v", err)
	}
	for _, n := range names {
		if n == "servers" {
			t.Fatalf("RE-CLI-HOST-08 mistakenly listed 'servers' container key: %v", names)
		}
	}

	// RE-CLI-HOST-10: tomlHeaderOf rejects array literals.
	for _, bad := range []string{`["a", "b"]`, `[1, 2]`, `["a"],`, `[a = 1]`, `[]`} {
		if got := tomlHeaderOf(bad); got != "" {
			t.Fatalf("RE-CLI-HOST-10 tomlHeaderOf(%q) = %q, want empty", bad, got)
		}
	}
	if got := tomlHeaderOf(`[mcp_servers.demo] # note`); got != `[mcp_servers.demo]` {
		t.Fatalf("RE-CLI-HOST-10 tomlHeaderOf valid header = %q", got)
	}

	// RE-CLI-HOST-12: parseTomlMcpComponents matches exact "command" key.
	comps := parseTomlMcpComponents("[mcp_servers.foo]\ncommand = \"real\"\ncommand_args = \"wrong\"\n", "config.toml")
	if len(comps) != 1 || comps[0].Command != "real" {
		t.Fatalf("RE-CLI-HOST-12 expected command='real', got %+v", comps)
	}

	// RE-CLI-HOST-13: dropDanglingCommaBeforeBrace ignores commas inside strings.
	inStr := `{"note": "a,}", "x": 1}`
	outStr, fixed := dropDanglingCommaBeforeBrace(inStr)
	if fixed || outStr != inStr {
		t.Fatalf("RE-CLI-HOST-13 mutated string literal: fixed=%v out=%q", fixed, outStr)
	}
}
