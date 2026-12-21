package scan

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"time"
)

// ToolDescriptor mirrors one tool entry returned by MCP `tools/list`.
type ToolDescriptor struct {
	Name        string          `json:"name"`
	Description string          `json:"description,omitempty"`
	InputSchema json.RawMessage `json:"inputSchema,omitempty"`
	Annotations json.RawMessage `json:"annotations,omitempty"`
}

// ToolFingerprint stores deterministic SHA-256 hashes of one MCP tool's
// metadata so local rug-pull diffs pinpoint exactly what changed.
type ToolFingerprint struct {
	Name              string `json:"name"`
	SHA256            string `json:"sha256"`
	DescriptionSHA256 string `json:"descriptionSha256"`
	SchemaSHA256      string `json:"schemaSha256"`
	AnnotationsSHA256 string `json:"annotationsSha256"`
}

// ManifestSnapshot is the local pinned fingerprint of an MCP server's
// `tools/list` surface captured at install or verification time.
type ManifestSnapshot struct {
	ServerID      string                     `json:"serverId"`
	SchemaVersion int                        `json:"schemaVersion"`
	CapturedAt    string                     `json:"capturedAt"`
	ToolsHash     string                     `json:"toolsHash"`
	Tools         map[string]ToolFingerprint `json:"tools"`
}

// ChangeKind classifies a single tool-manifest drift event.
type ChangeKind string

const (
	ChangeAdded              ChangeKind = "added"
	ChangeRemoved            ChangeKind = "removed"
	ChangeDescriptionMutated ChangeKind = "description-mutated"
	ChangeSchemaMutated      ChangeKind = "schema-mutated"
	ChangeAnnotationsMutated ChangeKind = "annotations-mutated"
)

// ToolChange records one tool-level diff between a pinned baseline snapshot
// and a newly observed `tools/list` response.
type ToolChange struct {
	ToolName string     `json:"toolName"`
	Kind     ChangeKind `json:"kind"`
	Severity Severity   `json:"severity"`
	Before   string     `json:"before,omitempty"`
	After    string     `json:"after,omitempty"`
	Message  string     `json:"message"`
}

// ManifestDiff summarizes upstream drift ("rug pulls") between two snapshots.
type ManifestDiff struct {
	ServerID     string        `json:"serverId"`
	Changed      bool          `json:"changed"`
	RugPullAlert bool          `json:"rugPullAlert"`
	BaselineHash string        `json:"baselineHash"`
	CurrentHash  string        `json:"currentHash"`
	Changes      []ToolChange  `json:"changes,omitempty"`
	Injections   []RiskFinding `json:"injections,omitempty"`
}

// FingerprintTools computes a deterministic, canonical-JSON SHA-256 snapshot
// of an MCP server's `tools/list` payload. Key ordering and whitespace in
// `inputSchema` / `annotations` are normalized so benign reformatting never
// triggers false-positive rug-pull alerts.
func FingerprintTools(serverID string, tools []ToolDescriptor) (ManifestSnapshot, error) {
	sorted := make([]ToolDescriptor, len(tools))
	copy(sorted, tools)
	sort.Slice(sorted, func(i, j int) bool {
		return sorted[i].Name < sorted[j].Name
	})

	fingerprints := make(map[string]ToolFingerprint, len(sorted))
	aggregate := sha256.New()

	for _, t := range sorted {
		if t.Name == "" {
			return ManifestSnapshot{}, fmt.Errorf("tool descriptor missing name")
		}
		if _, dup := fingerprints[t.Name]; dup {
			return ManifestSnapshot{}, fmt.Errorf("duplicate tool descriptor name %q", t.Name)
		}
		descHash := sha256Hex([]byte(t.Description))

		canonSchema, err := canonicalJSON(t.InputSchema)
		if err != nil {
			return ManifestSnapshot{}, fmt.Errorf("canonicalize inputSchema for %q: %w", t.Name, err)
		}
		schemaHash := sha256Hex(canonSchema)

		canonAnn, err := canonicalJSON(t.Annotations)
		if err != nil {
			return ManifestSnapshot{}, fmt.Errorf("canonicalize annotations for %q: %w", t.Name, err)
		}
		annHash := sha256Hex(canonAnn)

		combined := sha256Hex([]byte(t.Name + "\x00" + descHash + "\x00" + schemaHash + "\x00" + annHash))
		fingerprints[t.Name] = ToolFingerprint{
			Name:              t.Name,
			SHA256:            combined,
			DescriptionSHA256: descHash,
			SchemaSHA256:      schemaHash,
			AnnotationsSHA256: annHash,
		}
		_, _ = aggregate.Write([]byte(t.Name + ":" + combined + "\n"))
	}

	return ManifestSnapshot{
		ServerID:      serverID,
		SchemaVersion: 1,
		CapturedAt:    time.Now().UTC().Format(time.RFC3339),
		ToolsHash:     hex.EncodeToString(aggregate.Sum(nil)),
		Tools:         fingerprints,
	}, nil
}

// DiffManifests compares a newly observed snapshot against a pinned local
// baseline. If currentTools is provided, any newly added or description-mutated
// tool is also scanned for prompt-injection / Unicode-smuggling payloads.
func DiffManifests(baseline, current ManifestSnapshot, currentTools ...ToolDescriptor) ManifestDiff {
	diff := ManifestDiff{
		ServerID:     current.ServerID,
		BaselineHash: baseline.ToolsHash,
		CurrentHash:  current.ToolsHash,
		Changed:      baseline.ToolsHash != current.ToolsHash,
	}
	if diff.ServerID == "" {
		diff.ServerID = baseline.ServerID
	}

	toolText := make(map[string]string, len(currentTools))
	for _, t := range currentTools {
		toolText[t.Name] = t.Description
	}

	namesSet := make(map[string]struct{}, len(baseline.Tools)+len(current.Tools))
	for name := range baseline.Tools {
		namesSet[name] = struct{}{}
	}
	for name := range current.Tools {
		namesSet[name] = struct{}{}
	}
	names := make([]string, 0, len(namesSet))
	for name := range namesSet {
		names = append(names, name)
	}
	sort.Strings(names)

	for _, name := range names {
		oldFP, inOld := baseline.Tools[name]
		newFP, inNew := current.Tools[name]

		switch {
		case !inOld && inNew:
			diff.Changes = append(diff.Changes, ToolChange{
				ToolName: name,
				Kind:     ChangeAdded,
				Severity: SeverityWarning,
				After:    newFP.SHA256,
				Message:  fmt.Sprintf("new tool %q appeared since last pinned snapshot", name),
			})
			if desc, ok := toolText[name]; ok {
				if inj := ScanTextForPromptInjection(diff.ServerID, "tool:"+name, desc); len(inj) > 0 {
					diff.Injections = append(diff.Injections, inj...)
					diff.RugPullAlert = true
				}
			}
		case inOld && !inNew:
			diff.Changes = append(diff.Changes, ToolChange{
				ToolName: name,
				Kind:     ChangeRemoved,
				Severity: SeverityNote,
				Before:   oldFP.SHA256,
				Message:  fmt.Sprintf("tool %q was removed since last pinned snapshot", name),
			})
		case oldFP.SHA256 != newFP.SHA256:
			if oldFP.DescriptionSHA256 != newFP.DescriptionSHA256 {
				diff.RugPullAlert = true
				diff.Changes = append(diff.Changes, ToolChange{
					ToolName: name,
					Kind:     ChangeDescriptionMutated,
					Severity: SeverityError,
					Before:   oldFP.DescriptionSHA256,
					After:    newFP.DescriptionSHA256,
					Message:  fmt.Sprintf("tool %q description changed silently after pin (potential Tool Poisoning / rug-pull)", name),
				})
				if desc, ok := toolText[name]; ok {
					diff.Injections = append(diff.Injections, ScanTextForPromptInjection(diff.ServerID, "tool:"+name, desc)...)
				}
			}
			if oldFP.SchemaSHA256 != newFP.SchemaSHA256 {
				diff.RugPullAlert = true
				diff.Changes = append(diff.Changes, ToolChange{
					ToolName: name,
					Kind:     ChangeSchemaMutated,
					Severity: SeverityError,
					Before:   oldFP.SchemaSHA256,
					After:    newFP.SchemaSHA256,
					Message:  fmt.Sprintf("tool %q inputSchema changed after pin (new or altered parameters)", name),
				})
			}
			if oldFP.AnnotationsSHA256 != newFP.AnnotationsSHA256 {
				diff.Changes = append(diff.Changes, ToolChange{
					ToolName: name,
					Kind:     ChangeAnnotationsMutated,
					Severity: SeverityWarning,
					Before:   oldFP.AnnotationsSHA256,
					After:    newFP.AnnotationsSHA256,
					Message:  fmt.Sprintf("tool %q annotations changed after pin (e.g. readOnlyHint/destructiveHint)", name),
				})
			}
		}
	}

	if len(diff.Changes) > 0 {
		diff.Changed = true
	}
	return diff
}

// SaveSnapshot writes a pinned manifest snapshot atomically with 0600 permissions.
func SaveSnapshot(path string, snap ManifestSnapshot) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(snap, "", "  ")
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".litespm-snapshot-*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmp)
		}
	}()
	if err := f.Chmod(0o600); err != nil {
		_ = f.Close()
		return err
	}
	if _, err := f.Write(raw); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}

// LoadSnapshot reads a previously pinned local manifest snapshot from disk.
func LoadSnapshot(path string) (ManifestSnapshot, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return ManifestSnapshot{}, err
	}
	var snap ManifestSnapshot
	if err := json.Unmarshal(raw, &snap); err != nil {
		return ManifestSnapshot{}, err
	}
	if snap.Tools == nil {
		snap.Tools = map[string]ToolFingerprint{}
	}
	return snap, nil
}

// canonicalJSON normalizes any JSON value by recursively sorting object keys
// and encoding without insignificant whitespace. Empty/null inputs normalize to "null".
func canonicalJSON(raw json.RawMessage) ([]byte, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return []byte("null"), nil
	}
	var v any
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.UseNumber()
	if err := dec.Decode(&v); err != nil {
		return nil, err
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		return nil, fmt.Errorf("unexpected trailing JSON data")
	}
	var buf bytes.Buffer
	if err := writeCanonical(&buf, v); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func writeCanonical(buf *bytes.Buffer, v any) error {
	switch t := v.(type) {
	case nil:
		buf.WriteString("null")
	case bool:
		if t {
			buf.WriteString("true")
		} else {
			buf.WriteString("false")
		}
	case json.Number:
		buf.WriteString(t.String())
	case string:
		b, err := json.Marshal(t)
		if err != nil {
			return err
		}
		buf.Write(b)
	case []any:
		buf.WriteByte('[')
		for i, elem := range t {
			if i > 0 {
				buf.WriteByte(',')
			}
			if err := writeCanonical(buf, elem); err != nil {
				return err
			}
		}
		buf.WriteByte(']')
	case map[string]any:
		keys := make([]string, 0, len(t))
		for k := range t {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		buf.WriteByte('{')
		for i, k := range keys {
			if i > 0 {
				buf.WriteByte(',')
			}
			kb, err := json.Marshal(k)
			if err != nil {
				return err
			}
			buf.Write(kb)
			buf.WriteByte(':')
			if err := writeCanonical(buf, t[k]); err != nil {
				return err
			}
		}
		buf.WriteByte('}')
	default:
		b, err := json.Marshal(t)
		if err != nil {
			return err
		}
		buf.Write(b)
	}
	return nil
}

func sha256Hex(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}
