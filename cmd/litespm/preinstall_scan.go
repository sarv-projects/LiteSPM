package main

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/sarv-projects/litespm/internal/domain"
	"github.com/sarv-projects/litespm/internal/scan"
)

const (
	// preInstallMaxFiles bounds the number of text files loaded from a skill
	// or plugin tree for static pre-install risk inspection.
	preInstallMaxFiles = 256
	// preInstallMaxFileBytes bounds individual file reads during scanning.
	preInstallMaxFileBytes = 512 * 1024
)

// scanAndGatePreInstall runs scan.ScanPreInstall against a staged target.
// Warnings/notes are printed to stderr for transparency; any SeverityError
// finding causes a fail-closed LPSM-SECURITY-BLOCKED refusal.
func scanAndGatePreInstall(target scan.PreInstallTarget) (scan.PreInstallReport, error) {
	report := scan.ScanPreInstall(target)
	if len(report.Findings) > 0 {
		for _, f := range report.Findings {
			loc := f.File
			if f.Line > 0 && loc != "" {
				loc = fmt.Sprintf("%s:%d", loc, f.Line)
			}
			if loc == "" {
				loc = target.ID
			}
			level := strings.ToUpper(string(f.Severity))
			fmt.Fprintf(os.Stderr, "Security scan [%s] %s (%s): %s\n", level, f.Rule, loc, f.Message)
		}
	}
	if report.Blocked {
		reasons := make([]string, 0, len(report.Findings))
		for _, f := range report.Findings {
			if f.Severity == scan.SeverityError {
				reasons = append(reasons, fmt.Sprintf("%s (%s)", f.Rule, f.Message))
			}
		}
		return report, domain.NewError(
			"LPSM-SECURITY-BLOCKED",
			fmt.Sprintf("pre-install security scan blocked %s (risk score %d/100): %s",
				target.ID, report.RiskScore, strings.Join(reasons, "; ")),
			map[string]any{
				"targetId":  target.ID,
				"kind":      target.Kind,
				"riskScore": report.RiskScore,
				"blocked":   true,
				"findings":  report.Findings,
			},
		)
	}
	return report, nil
}

// collectPreInstallFiles walks dir and collects up to preInstallMaxFiles
// small UTF-8 candidate files, prioritizing manifests, SKILL.md, and hooks
// before generic files so the cap never hides high-risk entrypoints.
func collectPreInstallFiles(dir string) (map[string]string, error) {
	type candidate struct {
		rel      string
		abs      string
		priority int
	}
	var cands []candidate
	err := filepath.WalkDir(dir, func(path string, d os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			if d.Name() == ".git" || d.Name() == "node_modules" {
				return filepath.SkipDir
			}
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		rel, err := filepath.Rel(dir, path)
		if err != nil {
			return nil
		}
		rel = filepath.ToSlash(rel)
		if !isPreInstallScanCandidate(rel) {
			return nil
		}
		cands = append(cands, candidate{
			rel:      rel,
			abs:      path,
			priority: preInstallFilePriority(rel),
		})
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Slice(cands, func(i, j int) bool {
		if cands[i].priority != cands[j].priority {
			return cands[i].priority < cands[j].priority
		}
		return cands[i].rel < cands[j].rel
	})
	if len(cands) > preInstallMaxFiles {
		cands = cands[:preInstallMaxFiles]
	}

	files := make(map[string]string, len(cands))
	for _, c := range cands {
		info, err := os.Stat(c.abs)
		if err != nil || info.IsDir() || info.Size() > preInstallMaxFileBytes {
			continue
		}
		data, err := os.ReadFile(c.abs)
		if err != nil {
			continue
		}
		files[c.rel] = string(data)
	}
	return files, nil
}

func preInstallFilePriority(rel string) int {
	lower := strings.ToLower(rel)
	base := filepath.Base(lower)
	switch {
	case base == "skill.md" || base == "plugin.json":
		return 0
	case strings.Contains(lower, "hook") || strings.Contains(lower, "script"):
		return 1
	case strings.HasSuffix(lower, ".sh") || strings.HasSuffix(lower, ".ps1") || strings.HasSuffix(lower, ".cmd") || strings.HasSuffix(lower, ".bat"):
		return 2
	case strings.HasSuffix(lower, ".json") || strings.HasSuffix(lower, ".toml") || strings.HasSuffix(lower, ".yaml") || strings.HasSuffix(lower, ".yml"):
		return 3
	default:
		return 4
	}
}

func isPreInstallScanCandidate(rel string) bool {
	lower := strings.ToLower(rel)
	ext := filepath.Ext(lower)
	switch ext {
	case ".md", ".mdx", ".txt", ".json", ".jsonc", ".toml", ".yaml", ".yml",
		".sh", ".bash", ".zsh", ".ps1", ".cmd", ".bat",
		".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".py", ".rb", ".pl":
		return true
	case "":
		base := filepath.Base(lower)
		return strings.Contains(lower, "/hooks/") || base == "install" || base == "preinstall" || base == "postinstall"
	default:
		return false
	}
}

// scanAndGateDirectory loads candidate files from dir and runs
// scanAndGatePreInstall with kind ("skill" or "plugin").
func scanAndGateDirectory(id, kind, dir string) (scan.PreInstallReport, error) {
	files, err := collectPreInstallFiles(dir)
	if err != nil {
		return scan.PreInstallReport{}, fmt.Errorf("read %s files for pre-install scan: %w", kind, err)
	}
	return scanAndGatePreInstall(scan.PreInstallTarget{
		ID:    id,
		Kind:  kind,
		Files: files,
	})
}
