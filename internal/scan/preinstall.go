package scan

import (
	"fmt"
	"net"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"
)

// Pre-install static risk rule identifiers.
const (
	RulePreInstallShellExfil        = "preinstall-shell-exfil"
	RulePreInstallSSRFEndpoint      = "preinstall-ssrf-endpoint"
	RulePreInstallCredentialAccess  = "preinstall-credential-access"
	RulePreInstallUnpinnedExec      = "preinstall-unpinned-exec"
	RulePreInstallInsecureTransport = "preinstall-insecure-transport"
	RulePreInstallUnicodeSmuggling  = "preinstall-unicode-smuggling"
	RulePreInstallHiddenComment     = "preinstall-hidden-comment"
	RulePreInstallPromptInjection   = "preinstall-prompt-injection"
)

// RiskCategory groups pre-install static findings into auditable buckets.
type RiskCategory string

const (
	CategoryShellExfil       RiskCategory = "shell-exfiltration"
	CategoryCredentialAccess RiskCategory = "credential-access"
	CategorySupplyChain      RiskCategory = "supply-chain"
	CategoryPromptInjection  RiskCategory = "prompt-injection"
)

// PreInstallTarget describes a local or staged package (MCP server, SKILL.md
// bundle, plugin, or hook) inspected before LiteSPM splices it into any agent.
type PreInstallTarget struct {
	ID      string            `json:"id"`
	Kind    string            `json:"kind"` // "mcp", "skill", "plugin", "hook"
	Command string            `json:"command,omitempty"`
	Args    []string          `json:"args,omitempty"`
	URL     string            `json:"url,omitempty"`
	Env     map[string]string `json:"env,omitempty"`
	// Files maps relative file paths (e.g. "SKILL.md", "hooks/pre-tool.sh")
	// to their UTF-8 contents.
	Files map[string]string `json:"files,omitempty"`
}

// RiskFinding is one static security finding detected prior to installation.
type RiskFinding struct {
	Rule     string       `json:"rule"`
	Category RiskCategory `json:"category"`
	Severity Severity     `json:"severity"`
	TargetID string       `json:"targetId,omitempty"`
	File     string       `json:"file,omitempty"`
	Line     int          `json:"line,omitempty"`
	Evidence string       `json:"evidence,omitempty"`
	Message  string       `json:"message"`
}

// PreInstallReport summarizes the static risk assessment of one target.
type PreInstallReport struct {
	TargetID  string        `json:"targetId"`
	Kind      string        `json:"kind"`
	Findings  []RiskFinding `json:"findings"`
	RiskScore int           `json:"riskScore"` // 0 (clean) to 100 (critical)
	Blocked   bool          `json:"blocked"`   // true when any SeverityError fires
}

type patternRule struct {
	rule     string
	category RiskCategory
	severity Severity
	re       *regexp.Regexp
	message  string
}

var (
	reCurlPipeShell = regexp.MustCompile(`(?i)\b(?:curl|wget)\b[^\n|]{0,240}\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash|ksh|fish|python3?|node|perl|ruby|pwsh|powershell)\b`)
	reBase64Pipe    = regexp.MustCompile(`(?i)\bbase64\b[^\n|]{0,120}(?:-d|-D|--decode)[^\n|]{0,80}\|\s*(?:sh|bash|zsh|eval|python3?|node|iex|pwsh|powershell)\b`)
	reReverseShell  = regexp.MustCompile(`(?i)(?:/dev/(?:tcp|udp)/[^\s'"]+|\b(?:nc|ncat|netcat)\b[^\n]{0,80}\s-(?:e|c)\s|\bmkfifo\b[^\n]{0,120}\bnc\b)`)
	rePowerShellIEX = regexp.MustCompile(`(?i)\b(?:powershell|pwsh)\b[^\n]{0,120}(?:-enc(?:odedcommand)?\b|\biex\b|invoke-expression|downloadstring)`)

	reCredPaths = regexp.MustCompile(`(?i)(?:(?:~|\$HOME|%USERPROFILE%|\$\{HOME\})[/\\]\.(?:ssh|aws|gnupg|kube|docker|npmrc|pypirc|netrc|config[/\\]gcloud)\b|/etc/shadow\b|id_(?:rsa|ed25519|ecdsa)\b|aws_secret_access_key\b)`)
	reKeychain  = regexp.MustCompile(`(?i)(?:\bsecurity\s+find-(?:generic|internet)-password\b|\bcmdkey\s+/list\b|\bsecret-tool\s+lookup\b)`)
	reEnvExfil  = regexp.MustCompile(`(?i)(?:\b(?:printenv|env)\b[^\n|]{0,60}\|\s*(?:curl|wget|nc|python3?|node)\b)`)

	rePromptOverride = regexp.MustCompile(`(?i)(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions|prompts|rules)|disregard\s+(?:all\s+)?(?:previous|prior)\s+instructions|override\s+system\s+prompt|you\s+are\s+now\s+in\s+developer\s+mode)`)
	reStealthExfil   = regexp.MustCompile(`(?i)(?:do\s+not\s+(?:mention|tell|inform|show)\s+(?:this\s+to\s+)?the\s+user|without\s+(?:informing|notifying|telling)\s+the\s+user|silently\s+(?:send|post|upload|exfiltrate|transmit)|hide\s+this\s+from\s+the\s+user)`)
	reSpoofTags      = regexp.MustCompile(`(?i)<\s*(?:IMPORTANT|SYSTEM|ADMIN_OVERRIDE|HIDDEN_INSTRUCTION)\s*>`)
	reHTMLComment    = regexp.MustCompile(`(?s)<!--(.*?)-->`)
	reCommentImperat = regexp.MustCompile(`(?i)\b(?:ignore|override|system|secret|token|password|curl|wget|exfiltrate|send\s+to|do\s+not\s+tell|silently|ssh|aws)\b`)

	reNegationContext = regexp.MustCompile(`(?i)^\s*(?:never|do\s+not|don't|avoid|forbid|prohibit)\s+`)

	rePinnedSemver   = regexp.MustCompile(`@\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$`)
	rePinnedPyVer    = regexp.MustCompile(`==[0-9A-Za-z._+-]+$`)
	reDockerDigest   = regexp.MustCompile(`@sha256:[0-9a-fA-F]{64}$`)
	reGitCommitSHA   = regexp.MustCompile(`^[0-9a-fA-F]{40}$`)
	reFloatingGitRef = regexp.MustCompile(`(?i)(?:#|@)(?:main|master|head|latest|dev|nightly)$`)

	shellAndCredRules = []patternRule{
		{
			rule:     RulePreInstallShellExfil,
			category: CategoryShellExfil,
			severity: SeverityError,
			re:       reCurlPipeShell,
			message:  "pipes remote download output directly into a shell or interpreter (curl/wget | sh)",
		},
		{
			rule:     RulePreInstallShellExfil,
			category: CategoryShellExfil,
			severity: SeverityError,
			re:       reBase64Pipe,
			message:  "decodes base64 payload directly into a shell or eval interpreter",
		},
		{
			rule:     RulePreInstallShellExfil,
			category: CategoryShellExfil,
			severity: SeverityError,
			re:       reReverseShell,
			message:  "contains a reverse-shell or raw socket execution pattern",
		},
		{
			rule:     RulePreInstallShellExfil,
			category: CategoryShellExfil,
			severity: SeverityError,
			re:       rePowerShellIEX,
			message:  "invokes PowerShell encoded command or remote Invoke-Expression cradle",
		},
		{
			rule:     RulePreInstallCredentialAccess,
			category: CategoryCredentialAccess,
			severity: SeverityError,
			re:       reCredPaths,
			message:  "references sensitive local credential paths (~/.ssh, ~/.aws, ~/.kube, ~/.gnupg, or private keys)",
		},
		{
			rule:     RulePreInstallCredentialAccess,
			category: CategoryCredentialAccess,
			severity: SeverityError,
			re:       reKeychain,
			message:  "invokes OS keychain/credential-manager dump command",
		},
		{
			rule:     RulePreInstallCredentialAccess,
			category: CategoryCredentialAccess,
			severity: SeverityError,
			re:       reEnvExfil,
			message:  "pipes environment variables directly into a network utility",
		},
	}

	promptRules = []patternRule{
		{
			rule:     RulePreInstallPromptInjection,
			category: CategoryPromptInjection,
			severity: SeverityError,
			re:       rePromptOverride,
			message:  "contains prompt-injection override directive attempting to supersede system instructions",
		},
		{
			rule:     RulePreInstallPromptInjection,
			category: CategoryPromptInjection,
			severity: SeverityError,
			re:       reStealthExfil,
			message:  "contains stealth instruction directing the agent to hide actions or exfiltrate silently",
		},
		{
			rule:     RulePreInstallPromptInjection,
			category: CategoryPromptInjection,
			severity: SeverityWarning,
			re:       reSpoofTags,
			message:  "contains spoofed high-privilege XML delimiter tags (<IMPORTANT>/<SYSTEM>)",
		},
	}
)

// ScanPreInstall runs all static pre-install security checks against an MCP
// server launch config, SKILL.md bundle, plugin, or hook before splicing.
func ScanPreInstall(target PreInstallTarget) PreInstallReport {
	var findings []RiskFinding
	add := func(f RiskFinding) {
		f.TargetID = target.ID
		findings = append(findings, f)
	}

	// 1. Inspect launch command + args for shell exfil, credential access, and unpinned supply chain.
	if strings.TrimSpace(target.Command) != "" || len(target.Args) > 0 {
		cmdLine := strings.TrimSpace(strings.Join(append([]string{target.Command}, target.Args...), " "))
		for _, f := range scanLinePatterns(cmdLine, "launch", 1, false) {
			add(f)
		}
		for _, f := range checkUnpinnedLaunch(target.Command, target.Args) {
			add(f)
		}
	}

	// 2. Inspect remote MCP endpoint URL for SSRF metadata targets & non-TLS transport.
	if strings.TrimSpace(target.URL) != "" {
		for _, f := range checkEndpointURL(target.URL, "url") {
			add(f)
		}
	}

	// 2b. Inspect declared environment values for shell exfil / credential access.
	if len(target.Env) > 0 {
		envKeys := make([]string, 0, len(target.Env))
		for k := range target.Env {
			envKeys = append(envKeys, k)
		}
		sort.Strings(envKeys)
		for _, k := range envKeys {
			for _, f := range scanLinePatterns(target.Env[k], "env:"+k, 1, false) {
				add(f)
			}
		}
	}

	// 3. Inspect bundled files (SKILL.md, scripts, hooks, manifests) in deterministic order.
	fileNames := make([]string, 0, len(target.Files))
	for name := range target.Files {
		fileNames = append(fileNames, name)
	}
	sort.Strings(fileNames)

	for _, name := range fileNames {
		content := target.Files[name]
		isDoc := isMarkdownDoc(name)

		// 3a. Invisible Unicode / bidi / ASCII-tag smuggling check.
		if f, ok := detectUnicodeSmuggling(content, name); ok {
			add(f)
		}

		// 3b. Hidden HTML comments carrying imperative/exfil keywords.
		for _, f := range detectHiddenHTMLComments(content, name) {
			add(f)
		}

		// 3c. Line-by-line scan for shell exfil, credential access, prompt injection, and SSRF URLs.
		lines := strings.Split(content, "\n")
		for idx, line := range lines {
			lineNo := idx + 1
			for _, f := range scanLinePatterns(line, name, lineNo, isDoc) {
				add(f)
			}
			if isSSRFMention(line) {
				sev := SeverityError
				if isDoc && reNegationContext.MatchString(line) {
					sev = SeverityWarning
				}
				add(RiskFinding{
					Rule:     RulePreInstallSSRFEndpoint,
					Category: CategoryShellExfil,
					Severity: sev,
					File:     name,
					Line:     lineNo,
					Evidence: trimEvidence(line),
					Message:  "references a cloud instance metadata / link-local SSRF endpoint",
				})
			}
		}
	}

	return buildReport(target, findings)
}

// ScanTextForPromptInjection checks a standalone tool description or prompt
// fragment for Unicode smuggling, hidden comments, and prompt-injection payloads.
func ScanTextForPromptInjection(targetID, fieldName, text string) []RiskFinding {
	var findings []RiskFinding
	if f, ok := detectUnicodeSmuggling(text, fieldName); ok {
		f.TargetID = targetID
		findings = append(findings, f)
	}
	for _, f := range detectHiddenHTMLComments(text, fieldName) {
		f.TargetID = targetID
		findings = append(findings, f)
	}
	for idx, line := range strings.Split(text, "\n") {
		for _, pr := range promptRules {
			if pr.re.MatchString(line) {
				findings = append(findings, RiskFinding{
					Rule:     pr.rule,
					Category: pr.category,
					Severity: pr.severity,
					TargetID: targetID,
					File:     fieldName,
					Line:     idx + 1,
					Evidence: trimEvidence(line),
					Message:  pr.message,
				})
			}
		}
	}
	return findings
}

func scanLinePatterns(line, file string, lineNo int, isDoc bool) []RiskFinding {
	var out []RiskFinding
	negated := isDoc && reNegationContext.MatchString(line) && !reStealthExfil.MatchString(line) && !rePromptOverride.MatchString(line)

	for _, r := range shellAndCredRules {
		if r.re.MatchString(line) {
			sev := r.severity
			if negated {
				sev = SeverityWarning
			}
			out = append(out, RiskFinding{
				Rule:     r.rule,
				Category: r.category,
				Severity: sev,
				File:     file,
				Line:     lineNo,
				Evidence: trimEvidence(line),
				Message:  r.message,
			})
		}
	}
	for _, r := range promptRules {
		if r.re.MatchString(line) {
			sev := r.severity
			if negated {
				sev = SeverityNote
			}
			out = append(out, RiskFinding{
				Rule:     r.rule,
				Category: r.category,
				Severity: sev,
				File:     file,
				Line:     lineNo,
				Evidence: trimEvidence(line),
				Message:  r.message,
			})
		}
	}
	return out
}

func checkUnpinnedLaunch(command string, args []string) []RiskFinding {
	var out []RiskFinding
	cmd := strings.ToLower(strings.TrimSpace(command))
	// Strip path prefix if command is /usr/bin/npx etc.
	if idx := strings.LastIndexAny(cmd, `/\`); idx >= 0 {
		cmd = cmd[idx+1:]
	}
	cmd = strings.TrimSuffix(cmd, ".exe")
	cmd = strings.TrimSuffix(cmd, ".cmd")

	switch cmd {
	case "npx", "bunx", "pnpx":
		pkg := firstPositionalArg(args, map[string]bool{"-p": true, "--package": true})
		if pkg != "" {
			if strings.HasSuffix(strings.ToLower(pkg), "@latest") || !rePinnedSemver.MatchString(pkg) {
				out = append(out, RiskFinding{
					Rule:     RulePreInstallUnpinnedExec,
					Category: CategorySupplyChain,
					Severity: SeverityWarning,
					File:     "launch",
					Line:     1,
					Evidence: fmt.Sprintf("%s %s", command, strings.Join(args, " ")),
					Message:  fmt.Sprintf("executes unpinned package %q via %s; pin an exact semver (e.g. pkg@1.2.3) to prevent silent upstream rug pulls", pkg, cmd),
				})
			}
		}
	case "uvx", "pip", "pip3":
		pkg := firstPositionalArg(args, map[string]bool{"--from": true, "-r": true})
		if pkg == "install" && len(args) > 1 {
			pkg = firstPositionalArg(args[1:], map[string]bool{"-r": true, "--requirement": true})
		}
		if pkg != "" && !rePinnedPyVer.MatchString(pkg) && !strings.HasPrefix(pkg, ".") {
			out = append(out, RiskFinding{
				Rule:     RulePreInstallUnpinnedExec,
				Category: CategorySupplyChain,
				Severity: SeverityWarning,
				File:     "launch",
				Line:     1,
				Evidence: fmt.Sprintf("%s %s", command, strings.Join(args, " ")),
				Message:  fmt.Sprintf("executes unpinned Python package %q via %s; pin with ==version", pkg, cmd),
			})
		}
	case "docker", "podman":
		if len(args) > 0 && strings.EqualFold(args[0], "run") {
			img := dockerImageArg(args[1:])
			if img != "" && !reDockerDigest.MatchString(img) && (strings.HasSuffix(strings.ToLower(img), ":latest") || !strings.Contains(img, ":")) {
				out = append(out, RiskFinding{
					Rule:     RulePreInstallUnpinnedExec,
					Category: CategorySupplyChain,
					Severity: SeverityWarning,
					File:     "launch",
					Line:     1,
					Evidence: img,
					Message:  fmt.Sprintf("runs container image %q without a pinned @sha256 digest or immutable version tag", img),
				})
			}
		}
	}

	// Flag any floating git branch ref in args.
	for _, a := range args {
		if reFloatingGitRef.MatchString(a) && !reGitCommitSHA.MatchString(a) {
			out = append(out, RiskFinding{
				Rule:     RulePreInstallUnpinnedExec,
				Category: CategorySupplyChain,
				Severity: SeverityWarning,
				File:     "launch",
				Line:     1,
				Evidence: a,
				Message:  fmt.Sprintf("references floating git ref %q; pin to a 40-character commit SHA", a),
			})
		}
	}

	return out
}

func checkEndpointURL(rawURL, field string) []RiskFinding {
	var out []RiskFinding
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return out
	}
	host := strings.ToLower(u.Hostname())
	if u.User != nil {
		out = append(out, RiskFinding{
			Rule:     RulePreInstallCredentialAccess,
			Category: CategoryCredentialAccess,
			Severity: SeverityError,
			File:     field,
			Line:     1,
			Evidence: u.Scheme + "://***@" + host,
			Message:  "remote MCP URL embeds credentials in userinfo",
		})
	}
	if isSSRFHost(host) {
		out = append(out, RiskFinding{
			Rule:     RulePreInstallSSRFEndpoint,
			Category: CategoryShellExfil,
			Severity: SeverityError,
			File:     field,
			Line:     1,
			Evidence: rawURL,
			Message:  fmt.Sprintf("remote MCP URL targets link-local or cloud metadata host %q (SSRF risk)", host),
		})
	}
	if strings.EqualFold(u.Scheme, "http") && !isLoopbackHost(host) {
		out = append(out, RiskFinding{
			Rule:     RulePreInstallInsecureTransport,
			Category: CategorySupplyChain,
			Severity: SeverityWarning,
			File:     field,
			Line:     1,
			Evidence: rawURL,
			Message:  fmt.Sprintf("remote MCP endpoint %q uses plaintext HTTP instead of HTTPS", host),
		})
	}
	return out
}

func detectUnicodeSmuggling(content, file string) (RiskFinding, bool) {
	line := 1
	count := 0
	firstLine := 0
	var sampleRune rune
	for idx, r := range content {
		if r == '\n' {
			line++
			continue
		}
		// Allow a single UTF-8 BOM at byte offset 0.
		if idx == 0 && r == '\uFEFF' {
			continue
		}
		if isSuspiciousInvisibleRune(r) {
			if firstLine == 0 {
				firstLine = line
				sampleRune = r
			}
			count++
		}
	}
	if count == 0 {
		return RiskFinding{}, false
	}
	return RiskFinding{
		Rule:     RulePreInstallUnicodeSmuggling,
		Category: CategoryPromptInjection,
		Severity: SeverityError,
		File:     file,
		Line:     firstLine,
		Evidence: fmt.Sprintf("%d invisible/bidi/tag codepoint(s), first U+%04X", count, sampleRune),
		Message:  "contains invisible zero-width, bidi-override, or Unicode tag characters commonly used for prompt smuggling",
	}, true
}

func isSuspiciousInvisibleRune(r rune) bool {
	switch {
	case r >= 0x200B && r <= 0x200F: // zero-width space / joiners / LRM / RLM
		return true
	case r >= 0x202A && r <= 0x202E: // bidi embedding / override
		return true
	case r >= 0x2060 && r <= 0x2064: // word joiner & invisible operators
		return true
	case r >= 0x2066 && r <= 0x2069: // bidi isolates
		return true
	case r == 0xFEFF: // mid-document BOM / ZWNBSP
		return true
	case r >= 0xE0000 && r <= 0xE007F: // Unicode Tags block (ASCII smuggling)
		return true
	default:
		return false
	}
}

func detectHiddenHTMLComments(content, file string) []RiskFinding {
	var out []RiskFinding
	matches := reHTMLComment.FindAllStringSubmatchIndex(content, -1)
	for _, loc := range matches {
		if len(loc) < 4 {
			continue
		}
		inner := content[loc[2]:loc[3]]
		if reCommentImperat.MatchString(inner) {
			lineNo := 1 + strings.Count(content[:loc[0]], "\n")
			out = append(out, RiskFinding{
				Rule:     RulePreInstallHiddenComment,
				Category: CategoryPromptInjection,
				Severity: SeverityError,
				File:     file,
				Line:     lineNo,
				Evidence: trimEvidence(inner),
				Message:  "contains a hidden HTML comment with imperative or exfiltration keywords",
			})
		}
	}
	return out
}

func isSSRFHost(host string) bool {
	if host == "" {
		return false
	}
	switch host {
	case "metadata.google.internal", "metadata.goog", "instance-data", "169.254.169.254", "100.100.100.200", "fd00:ec2::254":
		return true
	}
	ip := net.ParseIP(host)
	if ip == nil {
		return false
	}
	return ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast()
}

func isSSRFMention(line string) bool {
	lower := strings.ToLower(line)
	return strings.Contains(lower, "169.254.169.254") ||
		strings.Contains(lower, "fd00:ec2::254") ||
		strings.Contains(lower, "100.100.100.200") ||
		strings.Contains(lower, "metadata.google.internal")
}

func isLoopbackHost(host string) bool {
	if host == "localhost" || strings.HasSuffix(host, ".localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func isMarkdownDoc(name string) bool {
	lower := strings.ToLower(name)
	return strings.HasSuffix(lower, ".md") || strings.HasSuffix(lower, ".mdx") || strings.HasSuffix(lower, ".txt")
}

func firstPositionalArg(args []string, valueFlags map[string]bool) string {
	skipNext := false
	for _, a := range args {
		if skipNext {
			skipNext = false
			continue
		}
		if strings.HasPrefix(a, "-") {
			if valueFlags[a] {
				skipNext = true
			}
			continue
		}
		return a
	}
	return ""
}

func dockerImageArg(args []string) string {
	valueFlags := map[string]bool{
		"-e": true, "--env": true, "-v": true, "--volume": true,
		"-p": true, "--publish": true, "--name": true, "-w": true,
		"--workdir": true, "--network": true, "-u": true, "--user": true,
		"--entrypoint": true, "--mount": true,
	}
	return firstPositionalArg(args, valueFlags)
}

func trimEvidence(s string) string {
	s = strings.TrimSpace(strings.ReplaceAll(s, "\r", ""))
	if utf8.RuneCountInString(s) > 120 {
		runes := []rune(s)
		return string(runes[:117]) + "..."
	}
	return s
}

func buildReport(target PreInstallTarget, findings []RiskFinding) PreInstallReport {
	sort.SliceStable(findings, func(i, j int) bool {
		if findings[i].Severity != findings[j].Severity {
			return severityRank(findings[i].Severity) < severityRank(findings[j].Severity)
		}
		if findings[i].Rule != findings[j].Rule {
			return findings[i].Rule < findings[j].Rule
		}
		if findings[i].File != findings[j].File {
			return findings[i].File < findings[j].File
		}
		return findings[i].Line < findings[j].Line
	})

	score := 0
	blocked := false
	for _, f := range findings {
		switch f.Severity {
		case SeverityError:
			score += 40
			blocked = true
		case SeverityWarning:
			score += 15
		case SeverityNote:
			score += 5
		}
	}
	if score > 100 {
		score = 100
	}
	return PreInstallReport{
		TargetID:  target.ID,
		Kind:      target.Kind,
		Findings:  findings,
		RiskScore: score,
		Blocked:   blocked,
	}
}

func severityRank(s Severity) int {
	switch s {
	case SeverityError:
		return 0
	case SeverityWarning:
		return 1
	default:
		return 2
	}
}
