package host

import (
	"strings"
	"testing"
)

func TestSpliceTOMLBridgeBlockPreservesSubsequentTableKeys(t *testing.T) {
	orig := strings.Join([]string{
		`model = "gpt-5"`,
		``,
		`[mcp_servers.litespm]`,
		`command = "/old/litespm"`,
		`args = ["bridge", "stdio", "--host", "codex"]`,
		``,
		`[mcp_servers.other]`,
		`command = "npx"`,
		`args = ["-y", "@example/other"]`,
		`env = { FOO = "bar" }`,
		``,
	}, "\n")

	replacement := "[mcp_servers.litespm]\ncommand = \"/new/litespm\"\nargs = [\"bridge\", \"stdio\", \"--host\", \"codex\"]"
	got := spliceTOMLBridgeBlock(orig, "[mcp_servers.litespm]", replacement)

	idxLitespm := strings.Index(got, "[mcp_servers.litespm]")
	idxOther := strings.Index(got, "[mcp_servers.other]")
	idxOtherCmd := strings.Index(got, `command = "npx"`)
	if idxLitespm < 0 || idxOther < 0 || idxOtherCmd < 0 {
		t.Fatalf("missing expected tables/keys in output:\n%s", got)
	}
	if !(idxLitespm < idxOther && idxOther < idxOtherCmd) {
		t.Fatalf("keys from [mcp_servers.other] were scrambled above [mcp_servers.litespm]:\n%s", got)
	}
	if err := verifyTOMLDocument(got); err != nil {
		t.Fatalf("spliced TOML invalid: %v\n%s", err, got)
	}
}

func TestStripJSONCommentsPreservesExactByteLengthForMultilineBlocks(t *testing.T) {
	orig := "{\n/* line 1\n   line 2\n   line 3 */\n  \"mcpServers\": {\n    \"a\": { \"command\": \"npx\" }\n  }\n}\n"
	stripped := stripJSONComments(orig)
	if len(stripped) != len(orig) {
		t.Fatalf("stripJSONComments changed byte length: got %d want %d\nstripped=%q", len(stripped), len(orig), stripped)
	}
	if strings.Count(stripped, "\n") != strings.Count(orig, "\n") {
		t.Fatalf("stripJSONComments dropped newlines: got %d want %d", strings.Count(stripped, "\n"), strings.Count(orig, "\n"))
	}
}

func TestBridgeEntryValueDiscriminatorsForCopilotAndCommandCode(t *testing.T) {
	copilot := BridgeTarget{ID: "github-copilot", Shape: ShapeLocalTypedString}
	v, ok := copilot.jsonEntryValue("/usr/local/bin/litespm").(map[string]any)
	if !ok || v["type"] != "local" {
		t.Fatalf("expected type=local for ShapeLocalTypedString, got %#v", v)
	}

	cmdCode := BridgeTarget{ID: "command-code", Shape: ShapeTransportString}
	v2, ok := cmdCode.jsonEntryValue("/usr/local/bin/litespm").(map[string]any)
	if !ok || v2["transport"] != "stdio" {
		t.Fatalf("expected transport=stdio for ShapeTransportString, got %#v", v2)
	}
}

func TestTOMLServerEntriesDoesNotBleedUnrelatedTables(t *testing.T) {
	content := strings.Join([]string{
		`[mcp_servers.github]`,
		`command = "npx"`,
		`args = ["-y", "@modelcontextprotocol/server-github"]`,
		``,
		`[profiles.default]`,
		`command = "SHOULD_NOT_OVERWRITE"`,
		`url = "https://wrong.example"`,
	}, "\n")

	spec := entrySpec{KeyPath: []string{"mcp_servers"}, Format: FormatTOML}
	entries := tomlServerEntries(spec, content)
	if len(entries) != 1 {
		t.Fatalf("expected 1 entry, got %d: %+v", len(entries), entries)
	}
	if entries[0].Command != "npx" || entries[0].Endpoint != "" {
		t.Fatalf("unrelated table bled into mcp_servers.github: %+v", entries[0])
	}
}
