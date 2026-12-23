package bundle

import (
	"fmt"
	"strings"
)

// Generated from web/data/bundles.json. Keep in sync with that source.
var items = map[string][]string{
	"agent-engineering-superpowers": {
		"skill:obra:using-superpowers",
		"skill:obra:brainstorming",
		"skill:obra:writing-plans",
		"skill:obra:executing-plans",
		"skill:obra:test-driven-development",
		"skill:obra:systematic-debugging",
		"skill:obra:verification-before-completion",
		"skill:obra:subagent-driven-development",
		"skill:obra:using-git-worktrees",
		"skill:obra:dispatching-parallel-agents",
		"skill:obra:requesting-code-review",
		"skill:obra:receiving-code-review",
		"skill:obra:finishing-a-development-branch",
		"skill:obra:writing-skills",
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
		"mcp:builtin:mcp-registry:io.github.upstash-context7",
	},
	"full-stack-web-dev": {
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
		"mcp:builtin:mcp-registry:io.github.microsoft-playwright-mcp",
		"mcp:builtin:mcp-registry:io.github.upstash-context7",
		"mcp:builtin:mcp-registry:com.vercel-vercel-mcp",
		"mcp:builtin:mcp-registry:io.github.ChromeDevTools-chrome-devtools-mcp",
		"skill:microsoft:playwright-cli",
		"skill:vercel:building-components",
	},
	"office-documents": {
		"skill:anthropics:pdf",
		"skill:anthropics:docx",
		"skill:anthropics:xlsx",
		"skill:anthropics:pptx",
		"skill:anthropics:brand-guidelines",
		"skill:anthropics:canvas-design",
		"skill:anthropics:theme-factory",
		"skill:anthropics:web-artifacts-builder",
	},
	"databases": {
		"mcp:builtin:mcp-registry:com.supabase-mcp",
		"mcp:builtin:mcp-registry:com.neon-mcp",
		"skill:neondatabase:neon-postgres",
		"skill:mongodb:mongodb-schema-design",
		"skill:mongodb:mongodb-query-optimizer",
		"mcp:builtin:mcp-registry:io.prisma-mcp",
		"skill:mongodb:mongodb-connection",
		"skill:mongodb:mongodb-search-and-ai",
	},
	"docs-grounded-coding": {
		"mcp:builtin:mcp-registry:io.github.upstash-context7",
		"skill:upstash:context7-mcp",
		"mcp:builtin:mcp-registry:io.github.brave-brave-search-mcp-server",
		"mcp:builtin:mcp-registry:io.github.firecrawl-firecrawl-mcp-server",
	},
	"browser-testing": {
		"mcp:builtin:mcp-registry:io.github.microsoft-playwright-mcp",
		"skill:github:playwright-explore-website",
		"skill:github:playwright-generate-test",
		"skill:microsoft:playwright-cli",
		"mcp:builtin:mcp-registry:io.github.ChromeDevTools-chrome-devtools-mcp",
		"skill:anthropics:webapp-testing",
	},
	"error-monitoring": {
		"mcp:builtin:mcp-registry:io.github.getsentry-sentry-mcp",
		"skill:getsentry:sentry-debug-issue",
		"skill:getsentry:sentry-fix-stack-traces",
		"mcp:builtin:mcp-registry:io.github.grafana-mcp-grafana",
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
	},
	"design-to-code": {
		"mcp:builtin:mcp-registry:com.figma.mcp-mcp",
		"skill:figma:figma-design-to-code",
		"skill:figma:figma-code-connect",
		"mcp:builtin:mcp-registry:io.github.microsoft-playwright-mcp",
		"mcp:builtin:mcp-registry:io.github.ChromeDevTools-chrome-devtools-mcp",
		"skill:anthropics:canvas-design",
		"skill:vercel:building-components",
	},
	"project-tracking": {
		"mcp:builtin:mcp-registry:app.linear-linear",
		"mcp:builtin:mcp-registry:com.notion-mcp",
		"mcp:builtin:mcp-registry:com.atlassian-atlassian-mcp-server",
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
		"skill:obra:writing-plans",
		"skill:obra:executing-plans",
	},
	"payments": {
		"mcp:builtin:mcp-registry:com.stripe-mcp",
		"skill:stripe:stripe-best-practices",
		"skill:stripe:stripe-docs",
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
		"mcp:builtin:mcp-registry:io.github.getsentry-sentry-mcp",
	},
	"cloud-infrastructure": {
		"mcp:builtin:mcp-registry:com.cloudflare.mcp-mcp",
		"skill:docker:docker-build-strategies",
		"skill:docker:docker-compose-patterns",
		"skill:hashicorp:terraform-policy",
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
		"mcp:builtin:mcp-registry:io.github.grafana-mcp-grafana",
		"skill:semgrep:code-security",
	},
	"build-your-own-mcp": {
		"skill:anthropics:build-mcp-server",
		"skill:anthropics:claude-api",
		"mcp:builtin:mcp-registry:io.github.upstash-context7",
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
		"skill:anthropics:skill-creator",
		"skill:semgrep:code-security",
	},
	"vibe-coding-frontend": {
		"mcp:builtin:mcp-registry:dev.uiarc-arc",
		"mcp:builtin:mcp-registry:app.goshipyard-shipyard",
		"mcp:builtin:mcp-registry:io.github.BuilderIO-agent-native-slides",
		"mcp:builtin:mcp-registry:gallery.a1-a1-gallery",
		"mcp:builtin:mcp-registry:io.github.upstash-context7",
		"skill:anthropics:canvas-design",
		"skill:vercel:building-components",
	},
	"designer-3d-visual-assets": {
		"mcp:builtin:mcp-registry:com.figma.mcp-mcp",
		"mcp:builtin:mcp-registry:gallery.a1-a1-gallery",
		"mcp:builtin:mcp-registry:io.github.nirholas-blender-mcp",
		"skill:anthropics:canvas-design",
		"skill:anthropics:theme-factory",
		"skill:anthropics:brand-guidelines",
		"skill:anthropics:algorithmic-art",
	},
	"security-and-appsec": {
		"skill:getsentry:security-review",
		"skill:anthropics:claude-security",
		"skill:getsentry:gha-security-review",
		"mcp:builtin:mcp-registry:io.github.cyanheads-osv-advisory-mcp-server",
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
		"skill:semgrep:code-security",
		"skill:semgrep:llm-security",
		"skill:anthropics:threat-model",
	},
	"tech-lead-and-architecture": {
		"skill:getsentry:architecture-review",
		"skill:getsentry:code-review",
		"skill:getsentry:find-bugs",
		"skill:anthropics:architecture",
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
		"mcp:builtin:mcp-registry:io.github.upstash-context7",
	},
	"backend-distributed-systems": {
		"skill:upstash:upstash-redis-js",
		"skill:upstash:upstash-vector-js",
		"skill:neondatabase:neon-postgres-egress-optimizer",
		"mcp:builtin:mcp-registry:io.github.redis-mcp-redis",
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
		"mcp:builtin:mcp-registry:com.neon-mcp",
		"skill:neondatabase:neon-postgres",
		"mcp:builtin:mcp-registry:io.github.grafana-mcp-grafana",
		"mcp:builtin:mcp-registry:io.github.getsentry-sentry-mcp",
	},
	"mobile-app-development": {
		"mcp:builtin:mcp-registry:io.github.callstack-agent-device",
		"mcp:builtin:mcp-registry:io.github.iksnerd-adb-mcp",
		"mcp:builtin:mcp-registry:so.agentcloud-ios-simulator",
		"skill:getsentry:sentry-snapshots-cocoa",
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
		"skill:callstackincubator:create-react-native-library",
		"skill:callstackincubator:assess-react-native-migration",
	},
	"ai-agents-and-sdk": {
		"skill:vercel:build-agents",
		"skill:anthropics:claude-api",
		"skill:anthropics:skill-creator",
		"mcp:builtin:mcp-registry:io.github.upstash-context7",
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
	},
	"leaderboard-discovery-alignment": {
		"skill:vercel-labs:find-skills",
		"skill:mattpocock:grill-me",
		"skill:mattpocock:grill-with-docs",
		"skill:vercel-labs:agent-browser",
		"skill:designed-by-ai:design-mobile-apps",
		"skill:mattpocock:codebase-design",
		"skill:mattpocock:domain-modeling",
		"skill:mattpocock:implement-spec",
		"mcp:builtin:mcp-registry:io.github.upstash-context7",
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
	},
	"programmatic-video-motion": {
		"skill:vercel-labs:remotion",
		"skill:vercel-labs:remotion-best-practices",
		"skill:vercel-labs:react-three-fiber",
		"skill:vercel-labs:create-remotion-geist",
		"skill:anthropics:canvas-design",
		"skill:anthropics:algorithmic-art",
		"mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
	},
}

func Items(id string) ([]string, bool) { v, ok := items[id]; return append([]string(nil), v...), ok }

func IDs() []string {
	out := make([]string, 0, len(items))
	for id := range items {
		out = append(out, id)
	}
	return out
}

// NormalizeOnly validates a --only bundle type filter value and returns its
// canonical form ("", "mcp", "skill", or "plugin").
func NormalizeOnly(raw string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "all":
		return "", nil
	case "mcp", "mcps":
		return "mcp", nil
	case "skill", "skills":
		return "skill", nil
	case "plugin", "plugins":
		return "plugin", nil
	default:
		return "", fmt.Errorf("invalid --only %q: must be all, mcp, skills, or plugins", raw)
	}
}

// FilterByKind filters a slice of catalog listing IDs by a normalized --only
// kind ("", "mcp", "skill", or "plugin").
func FilterByKind(ids []string, only string) ([]string, error) {
	kind, err := NormalizeOnly(only)
	if err != nil {
		return nil, err
	}
	if kind == "" {
		return append([]string(nil), ids...), nil
	}
	prefix := kind + ":"
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if strings.HasPrefix(id, prefix) {
			out = append(out, id)
		}
	}
	return out, nil
}
