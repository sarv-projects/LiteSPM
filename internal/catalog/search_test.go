package catalog

import (
	"testing"

	"github.com/sarv-projects/litespm/internal/domain"
)

func TestSearchIndexIsInstallableExcludesLocalDirAndUnpinnedPlugins(t *testing.T) {
	idx := NewSearchIndex()
	listings := []*domain.Listing{
		{ID: "plugin:claude:local", Kind: domain.KindPlugin, Name: "local-plug", Status: domain.ListingStatusActive, Installability: domain.InstallabilityMetadataVerified},
		{ID: "plugin:claude:unpinned", Kind: domain.KindPlugin, Name: "unpinned-plug", Status: domain.ListingStatusActive, Installability: domain.InstallabilityMetadataVerified},
		{ID: "plugin:claude:pinned", Kind: domain.KindPlugin, Name: "pinned-plug", Status: domain.ListingStatusActive, Installability: domain.InstallabilityMetadataVerified},
		{ID: "mcp:builtin:mcp-registry:github", Kind: domain.KindMCP, Name: "github", Status: domain.ListingStatusActive, Installability: domain.InstallabilityMetadataVerified},
	}
	versions := []*domain.VersionRecord{
		{
			ListingID: "plugin:claude:local",
			Version:   "1.0.0",
			Artifacts: []domain.ArtifactRef{{Type: domain.ArtifactLocalDir, Locator: "https://github.com/a/b", Subpath: "plugins/x", FetchPolicy: domain.FetchHeadRef}},
		},
		{
			ListingID: "plugin:claude:unpinned",
			Version:   "1.0.0",
			Artifacts: []domain.ArtifactRef{{Type: domain.ArtifactGitTree, Locator: "https://github.com/a/b.git", FetchPolicy: domain.FetchHeadRef}},
		},
		{
			ListingID: "plugin:claude:pinned",
			Version:   "1.0.0",
			Artifacts: []domain.ArtifactRef{{Type: domain.ArtifactGitTree, Locator: "https://github.com/a/b.git", ImmutableRef: "0123456789abcdef0123456789abcdef01234567", FetchPolicy: domain.FetchImmutable}},
		},
	}
	idx.Replace(listings, versions)

	client := &Client{index: idx}
	if client.IsListingInstallable(listings[0]) {
		t.Fatal("local-dir plugin must not be reported installable")
	}
	if client.IsListingInstallable(listings[1]) {
		t.Fatal("unpinned git-tree plugin must not be reported installable")
	}
	if !client.IsListingInstallable(listings[2]) {
		t.Fatal("pinned git-tree plugin should be reported installable")
	}
	if !client.IsListingInstallable(listings[3]) {
		t.Fatal("metadata_verified MCP should be reported installable")
	}
}

func TestSearchFiltersStopWordsAndPenalizesTestSpam(t *testing.T) {
	idx := NewSearchIndex()
	listings := []*domain.Listing{
		{ID: "mcp:builtin:mcp-registry:ai.smithery-BadRooBot-my_test_mcp", Kind: domain.KindMCP, Name: "my_test_mcp", Summary: "browse test", Status: domain.ListingStatusActive, Installability: domain.InstallabilityMetadataVerified},
		{ID: "mcp:builtin:mcp-registry:io.github.microsoft-playwright-mcp", Kind: domain.KindMCP, Name: "playwright-mcp", Summary: "Browser automation to browse the web", Status: domain.ListingStatusActive, Installability: domain.InstallabilityMetadataVerified},
	}
	idx.Replace(listings, nil)

	res := idx.Search("help my ai browse", SearchOptions{Limit: 10})
	if len(res) != 2 {
		t.Fatalf("expected 2 results for stopword query, got %d", len(res))
	}
	if res[0].Listing.ID != "mcp:builtin:mcp-registry:io.github.microsoft-playwright-mcp" {
		t.Fatalf("expected playwright-mcp ranked above test spam, got %s", res[0].Listing.ID)
	}
}

func TestSearchTypeIntentAndFirstPartyRanking(t *testing.T) {
	idx := NewSearchIndex()
	listings := []*domain.Listing{
		{ID: "mcp:builtin:mcp-registry:io.github.microsoft-playwright-mcp", Kind: domain.KindMCP, Name: "playwright-mcp", Summary: "Playwright browser automation MCP server", Status: domain.ListingStatusActive, Installability: domain.InstallabilityMetadataVerified},
		{ID: "skill:community:playwright", Kind: domain.KindSkill, Name: "playwright", Summary: "Playwright browser testing skill", Status: domain.ListingStatusActive, Installability: domain.InstallabilityMetadataVerified},
		{ID: "mcp:builtin:mcp-registry:io.github.randomuser-github", Kind: domain.KindMCP, Name: "github", Summary: "Community GitHub wrapper", Status: domain.ListingStatusActive, Installability: domain.InstallabilityMetadataVerified},
		{ID: "mcp:builtin:mcp-registry:io.github.github-github-mcp-server", Kind: domain.KindMCP, Name: "github-mcp-server", Summary: "Official GitHub MCP server", Status: domain.ListingStatusActive, Installability: domain.InstallabilityMetadataVerified},
	}
	idx.Replace(listings, nil)

	mcpRes := idx.Search("playwright mcp", SearchOptions{Limit: 10})
	if len(mcpRes) < 2 || mcpRes[0].Listing.Kind != domain.KindMCP {
		t.Fatalf("expected 'playwright mcp' to rank MCP first, got %+v", mcpRes)
	}

	skillRes := idx.Search("playwright skill", SearchOptions{Limit: 10})
	if len(skillRes) < 2 || skillRes[0].Listing.Kind != domain.KindSkill {
		t.Fatalf("expected 'playwright skill' to rank skill first, got %+v", skillRes)
	}

	ghRes := idx.Search("github mcp", SearchOptions{Limit: 10})
	if len(ghRes) < 2 || ghRes[0].Listing.ID != "mcp:builtin:mcp-registry:io.github.github-github-mcp-server" {
		t.Fatalf("expected official GitHub MCP server first for 'github mcp', got %s", ghRes[0].Listing.ID)
	}
}
