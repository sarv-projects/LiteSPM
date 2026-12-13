package host

// toml_verify.go — comment-aware TOML registration checks.
//
// VerifySetup for the TOML hosts used to answer "is the bridge registered?"
// with
//
//	strings.Contains(content, "[mcp_servers.litespm]") && strings.Contains(content, "bridge")
//
// Both halves match commented text: a hand-disabled table
// (`#[mcp_servers.litespm]`) contains the header as a substring, and the word
// "bridge" is satisfied by any comment or unrelated section. A host whose
// bridge the user had commented out therefore reported ready and no setup was
// offered — the exact self-confirming failure the JSON adapters already avoid
// by parsing their config instead of searching it.
//
// These helpers parse TOML the way parseTomlMcpComponents and mergeTOMLEntry
// already do: line-wise, dropping `#` comments (including trailing ones)
// before a header or value is matched. Like every line-wise reader here they
// do not model multi-line basic/literal strings; a `#` inside one is treated
// as a comment start, which cannot produce a false "ready" — it can only make
// a match fail, and that failure is reported as "missing" (setup is offered
// again), never as registered.

import "strings"

// stripTOMLComment returns line with any trailing `#` comment removed and the
// surrounding whitespace trimmed. Quote characters are honoured, so
// `command = "app#1"` keeps its value intact.
func stripTOMLComment(line string) string {
	var quote byte
	for i := 0; i < len(line); i++ {
		c := line[i]
		if quote != 0 {
			switch {
			case quote == '"' && c == '\\':
				i++ // skip the escaped byte
			case c == quote:
				quote = 0
			}
			continue
		}
		switch c {
		case '"', '\'':
			quote = c
		case '#':
			return strings.TrimSpace(line[:i])
		}
	}
	return strings.TrimSpace(line)
}

// tomlHeaderOf returns the live table header a line declares (e.g.
// "[mcp_servers.demo]"), or "" when the line declares none — a commented
// header, a key line, a comment, a blank, or an array literal like `["a", "b"]`.
// An inline comment is ignored, so `[mcp_servers.demo] # managed by hand`
// declares the header.
func tomlHeaderOf(line string) string {
	trimmed := stripTOMLComment(line)
	if len(trimmed) < 3 || trimmed[0] != '[' || trimmed[len(trimmed)-1] != ']' {
		return ""
	}
	inner := trimmed[1 : len(trimmed)-1]
	if strings.HasPrefix(trimmed, "[[") {
		if !strings.HasSuffix(trimmed, "]]") || len(trimmed) < 5 {
			return ""
		}
		inner = trimmed[2 : len(trimmed)-2]
	}
	if !isValidTOMLTableKey(inner) {
		return ""
	}
	return trimmed
}

// isValidTOMLTableKey reports whether s is a valid TOML dotted key path for a
// table header (bare or quoted key segments separated by dots, with no commas,
// equals signs, or unquoted brackets).
func isValidTOMLTableKey(s string) bool {
	s = strings.TrimSpace(s)
	if s == "" {
		return false
	}
	i := 0
	for {
		for i < len(s) && (s[i] == ' ' || s[i] == '\t') {
			i++
		}
		if i >= len(s) {
			return false // trailing dot or empty segment
		}
		switch s[i] {
		case '"':
			i++
			closed := false
			for i < len(s) {
				if s[i] == '\\' {
					i += 2
					continue
				}
				if s[i] == '"' {
					i++
					closed = true
					break
				}
				i++
			}
			if !closed {
				return false
			}
		case '\'':
			i++
			closed := false
			for i < len(s) {
				if s[i] == '\'' {
					i++
					closed = true
					break
				}
				i++
			}
			if !closed {
				return false
			}
		default:
			start := i
			for i < len(s) {
				c := s[i]
				if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-' {
					i++
					continue
				}
				break
			}
			if i == start {
				return false
			}
		}
		for i < len(s) && (s[i] == ' ' || s[i] == '\t') {
			i++
		}
		if i == len(s) {
			return true
		}
		if s[i] != '.' {
			return false
		}
		i++
	}
}

// tomlHeaderMatches reports whether line declares table as a live header,
// ignoring any inline comment.
func tomlHeaderMatches(line, table string) bool {
	return tomlHeaderOf(line) == table
}

// tomlSectionLines returns the live lines that belong to table (a header
// written exactly as e.g. "[mcp_servers.litespm]") and reports whether such a
// live header exists at all. Comment-only lines contribute nothing, and a
// commented header opens no section, so `#[mcp_servers.litespm]` is neither a
// section nor a registration.
func tomlSectionLines(content, table string) ([]string, bool) {
	var section []string
	inSection := false
	found := false
	for _, line := range strings.Split(content, "\n") {
		trimmed := stripTOMLComment(line)
		if trimmed == "" {
			continue
		}
		if hdr := tomlHeaderOf(line); hdr != "" {
			inSection = hdr == table
			if inSection {
				found = true
			}
			continue
		}
		if inSection {
			section = append(section, trimmed)
		}
	}
	return section, found
}

// tomlTableRegistered reports whether table exists as a live (non-commented)
// TOML table header in content.
func tomlTableRegistered(content, table string) bool {
	_, found := tomlSectionLines(content, table)
	return found
}

// tomlBridgeRegistered reports whether table exists as a live header and some
// live line inside it mentions "bridge" — the argv every LiteSPM bridge entry
// carries (`args = ["bridge", "stdio", "--host", ...]`). Scoping the second
// requirement to the table means a "bridge" word in an unrelated section or
// comment no longer registers the host as configured.
func tomlBridgeRegistered(content, table string) bool {
	section, found := tomlSectionLines(content, table)
	if !found {
		return false
	}
	for _, line := range section {
		if strings.Contains(line, "bridge") {
			return true
		}
	}
	return false
}

// tomlHeaderMatchesOrChild reports whether line declares the exact target
// table header (e.g. `[mcp_servers.foo]`) or a nested subtable under it
// (e.g. `[mcp_servers.foo.env]`).
func tomlHeaderMatchesOrChild(line, targetHeader string) bool {
	hdr := tomlHeaderOf(line)
	if hdr == "" {
		return false
	}
	if hdr == targetHeader {
		return true
	}
	if strings.HasPrefix(targetHeader, "[") && strings.HasSuffix(targetHeader, "]") {
		prefix := strings.TrimSuffix(targetHeader, "]") + "."
		return strings.HasPrefix(hdr, prefix)
	}
	return false
}

// tomlHasUnquotedDot reports whether s contains a '.' outside single or double quotes.
func tomlHasUnquotedDot(s string) bool {
	inDouble, inSingle, escaped := false, false, false
	for i := 0; i < len(s); i++ {
		c := s[i]
		if inDouble {
			if escaped {
				escaped = false
			} else if c == '\\' {
				escaped = true
			} else if c == '"' {
				inDouble = false
			}
			continue
		}
		if inSingle {
			if c == '\'' {
				inSingle = false
			}
			continue
		}
		switch c {
		case '"':
			inDouble = true
		case '\'':
			inSingle = true
		case '.':
			return true
		}
	}
	return false
}

// spliceTOMLBridgeBlock returns content with block (a table body with no
// surrounding blank lines, e.g. "[mcp_servers.litespm]\ncommand = ...") written
// exactly once: the live table declared by header is replaced when it exists,
// and the block is appended otherwise. Blank lines around the block are
// normalised to exactly one, so re-running the merge over its own output is
// byte-identical. The previous replacement kept the replaced region's leading
// newlines and prefixed the block with another one, so every re-run grew the
// user's config by a blank line.
func spliceTOMLBridgeBlock(content, header, block string) string {
	var prefix, suffix []string
	const (
		stateBefore = iota
		stateInBlock
		stateAfter
	)
	state := stateBefore
	for _, line := range strings.Split(content, "\n") {
		switch state {
		case stateBefore:
			if tomlHeaderMatchesOrChild(line, header) {
				state = stateInBlock
				continue
			}
			prefix = append(prefix, line)
		case stateInBlock:
			if tomlHeaderOf(line) != "" && !tomlHeaderMatchesOrChild(line, header) { // the next unrelated table closes the replaced body
				state = stateAfter
				suffix = append(suffix, line)
			}
		case stateAfter:
			if tomlHeaderMatchesOrChild(line, header) {
				state = stateInBlock
				continue
			}
			suffix = append(suffix, line)
		}
	}
	for len(prefix) > 0 && strings.TrimSpace(prefix[len(prefix)-1]) == "" {
		prefix = prefix[:len(prefix)-1]
	}
	for len(suffix) > 0 && strings.TrimSpace(suffix[0]) == "" {
		suffix = suffix[1:]
	}

	var b strings.Builder
	if len(prefix) > 0 {
		b.WriteString(strings.Join(prefix, "\n"))
		b.WriteString("\n\n")
	}
	b.WriteString(block)
	b.WriteString("\n")
	if len(suffix) > 0 {
		b.WriteString("\n")
		b.WriteString(strings.Join(suffix, "\n"))
	}
	return b.String()
}
