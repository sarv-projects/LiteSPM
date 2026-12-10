package catalog

import (
	"math"
	"sort"
	"strings"
	"sync"
	"unicode"

	"github.com/sarv-projects/litespm/internal/domain"
	"github.com/sarv-projects/litespm/internal/resolver"
)

// SearchOptions provides filtering and pagination for catalog queries.
type SearchOptions struct {
	Kind     domain.ListingKind
	Category string
	Limit    int
	Status   domain.ListingStatus
	// Summary asks for listings that carry only what a list row shows (id,
	// name, title, summary, kind, status, publisher, installability, the
	// newest version and the categories/keywords). The on-disk index then
	// never decodes a full document; the in-memory index ignores it.
	Summary bool
}

// SearchResult wraps a matched listing with relevance score.
type SearchResult struct {
	Listing       *domain.Listing `json:"listing"`
	Score         float64         `json:"score"`
	MatchedFields []string        `json:"matchedFields"`
}

// SearchIndex provides fast in-memory lexical search with token weighting.
type SearchIndex struct {
	mu       sync.RWMutex
	listings map[string]*domain.Listing // ID -> Listing
	// versions maps a listing id to its published version records. A listing
	// carries no launch line; the version record's component runtime does, so
	// an installer cannot start anything from the listings index alone.
	versions map[string][]*domain.VersionRecord
}

// NewSearchIndex initializes an empty search index.
func NewSearchIndex() *SearchIndex {
	return &SearchIndex{
		listings: make(map[string]*domain.Listing),
		versions: make(map[string][]*domain.VersionRecord),
	}
}

// IndexVersions bulk indexes published version records by listing id.
func (idx *SearchIndex) IndexVersions(versions []*domain.VersionRecord) {
	idx.mu.Lock()
	defer idx.mu.Unlock()
	for _, rec := range versions {
		if rec == nil || rec.ListingID == "" {
			continue
		}
		existing := idx.versions[rec.ListingID]
		replaced := false
		for i, prior := range existing {
			if prior.Version == rec.Version {
				existing[i] = rec
				replaced = true
				break
			}
		}
		if !replaced {
			existing = append(existing, rec)
		}
		idx.versions[rec.ListingID] = existing
	}
}

// VersionRecords returns the published version records for a listing, newest
// version first (semver precedence, so 1.10.0 beats 1.9.0) so "latest" is
// deterministic rather than map-ordered. Versions that do not parse as semver
// sort after every valid one, among themselves by descending string.
func (idx *SearchIndex) VersionRecords(listingID string) []*domain.VersionRecord {
	idx.mu.RLock()
	defer idx.mu.RUnlock()
	records := idx.versions[listingID]
	if len(records) == 0 {
		return nil
	}
	out := make([]*domain.VersionRecord, len(records))
	copy(out, records)
	sort.SliceStable(out, func(i, j int) bool { return versionNewer(out[i].Version, out[j].Version) })
	return out
}

// versionNewer reports whether version a is strictly newer than b.
func versionNewer(a, b string) bool {
	va, errA := resolver.ParseVersion(a)
	vb, errB := resolver.ParseVersion(b)
	switch {
	case errA == nil && errB == nil:
		if c := va.Compare(vb); c != 0 {
			return c > 0
		}
		return a > b
	case errA == nil:
		return true
	case errB == nil:
		return false
	default:
		return a > b
	}
}

// IndexListings bulk indexes or updates listings in memory.
func (idx *SearchIndex) IndexListings(listings []*domain.Listing) {
	idx.mu.Lock()
	defer idx.mu.Unlock()

	for _, l := range listings {
		if l != nil && l.ID != "" {
			idx.listings[l.ID] = l
		}
	}
}

// Replace atomically swaps the entire index contents. Sync builds a fresh
// index from the verified release and swaps it in, so listings withdrawn
// upstream disappear locally instead of lingering via merge-retain.
func (idx *SearchIndex) Replace(listings []*domain.Listing, versions []*domain.VersionRecord) {
	freshListings := make(map[string]*domain.Listing, len(listings))
	for _, l := range listings {
		if l != nil && l.ID != "" {
			freshListings[l.ID] = l
		}
	}
	freshVersions := make(map[string][]*domain.VersionRecord)
	for _, rec := range versions {
		if rec == nil || rec.ListingID == "" {
			continue
		}
		cur := freshVersions[rec.ListingID]
		replaced := false
		for i, prior := range cur {
			if prior.Version == rec.Version {
				cur[i] = rec
				replaced = true
				break
			}
		}
		if !replaced {
			cur = append(cur, rec)
		}
		freshVersions[rec.ListingID] = cur
	}
	idx.mu.Lock()
	defer idx.mu.Unlock()
	idx.listings = freshListings
	idx.versions = freshVersions
}

// Get retrieves a listing by its canonical ID.
func (idx *SearchIndex) Get(id string) (*domain.Listing, bool) {
	idx.mu.RLock()
	defer idx.mu.RUnlock()
	l, ok := idx.listings[id]
	return l, ok
}

// Count returns the total number of indexed listings.
func (idx *SearchIndex) Count() int {
	idx.mu.RLock()
	defer idx.mu.RUnlock()
	return len(idx.listings)
}

// IsInstallable reports whether l can be installed by this build, checking
// pinned-artifact requirements on plugins using indexed version records.
func (idx *SearchIndex) IsInstallable(l *domain.Listing) bool {
	if l == nil || !l.IsInstallable() {
		return false
	}
	if l.Kind != domain.KindPlugin {
		return true
	}
	idx.mu.RLock()
	recs := idx.versions[l.ID]
	idx.mu.RUnlock()
	for _, vr := range recs {
		if vr == nil {
			continue
		}
		for _, a := range vr.Artifacts {
			if a.Type == domain.ArtifactGitTree && a.FetchPolicy == domain.FetchImmutable && a.ImmutableRef != "" {
				return true
			}
		}
	}
	return false
}

// Search performs lexical query matching and ranking.
func (idx *SearchIndex) Search(query string, opts SearchOptions) []*SearchResult {
	idx.mu.RLock()
	defer idx.mu.RUnlock()

	queryNorm := strings.ToLower(strings.TrimSpace(query))
	rawTokens := tokenize(queryNorm)
	preferredKind := domain.ListingKind("")
	queryTokens := rawTokens
	if !strings.Contains(queryNorm, ":") {
		if opts.Kind == "" {
			preferredKind = detectKindIntent(rawTokens)
		}
		queryTokens = filterSearchStopWords(rawTokens)
	}
	coreSlug := ""
	if !strings.Contains(queryNorm, ":") && len(queryTokens) > 0 {
		coreSlug = strings.Join(queryTokens, "-")
	}

	var results []*SearchResult

	for _, l := range idx.listings {
		// Filter by Kind if specified
		if opts.Kind != "" && l.Kind != opts.Kind {
			continue
		}

		// Filter by Status (defaults to Active if not specified)
		reqStatus := opts.Status
		if reqStatus == "" {
			reqStatus = domain.ListingStatusActive
		}
		if l.Status != reqStatus {
			continue
		}

		// Filter by Category if specified
		if opts.Category != "" {
			hasCat := false
			catLower := strings.ToLower(opts.Category)
			for _, c := range l.Categories {
				if strings.ToLower(c) == catLower {
					hasCat = true
					break
				}
			}
			if !hasCat {
				continue
			}
		}

		// If query is empty, return all matching filters with baseline score
		if len(queryTokens) == 0 {
			results = append(results, &SearchResult{
				Listing: l,
				Score:   1.0,
			})
			continue
		}

		// Compute relevance score
		score, matchedFields := scoreListing(l, queryNorm, queryTokens, coreSlug, preferredKind)
		if score > 0 {
			results = append(results, &SearchResult{
				Listing:       l,
				Score:         score,
				MatchedFields: matchedFields,
			})
		}
	}

	// Sort descending by Score, then descending by GitHub stars, then ascending
	// by Name, then by ID. The stars + ID tie-break matters: dozens of rows share
	// a name ("GitHub"), and popular official repos should outrank zero-star clones.
	sort.Slice(results, func(i, j int) bool {
		if results[i].Score == results[j].Score {
			if results[i].Listing.VerificationSummary.ScoreStars != results[j].Listing.VerificationSummary.ScoreStars {
				return results[i].Listing.VerificationSummary.ScoreStars > results[j].Listing.VerificationSummary.ScoreStars
			}
			if results[i].Listing.Name == results[j].Listing.Name {
				return results[i].Listing.ID < results[j].Listing.ID
			}
			return results[i].Listing.Name < results[j].Listing.Name
		}
		return results[i].Score > results[j].Score
	})

	limit := opts.Limit
	if limit <= 0 {
		limit = 20
	}
	if len(results) > limit {
		results = results[:limit]
	}

	return results
}

func scoreListing(l *domain.Listing, queryNorm string, queryTokens []string, coreSlug string, preferredKind domain.ListingKind) (float64, []string) {
	var score float64
	var matchedFields []string

	nameLower := strings.ToLower(l.Name)
	titleLower := strings.ToLower(l.Title)
	summaryLower := strings.ToLower(l.Summary)
	idLower := strings.ToLower(l.ID)

	// Exact ID match
	if idLower == queryNorm {
		score += 100.0
		matchedFields = append(matchedFields, "id")
	}

	// Exact Name match
	if nameLower == queryNorm {
		score += 50.0
		matchedFields = append(matchedFields, "name_exact")
	} else if coreSlug != "" && (nameLower == coreSlug || nameLower == coreSlug+"-mcp" || nameLower == coreSlug+"-mcp-server") {
		score += 40.0
		matchedFields = append(matchedFields, "name_exact")
	} else if strings.HasPrefix(nameLower, queryNorm) || (coreSlug != "" && strings.HasPrefix(nameLower, coreSlug)) {
		score += 25.0
		matchedFields = append(matchedFields, "name_prefix")
	}

	// Token matches
	for _, token := range queryTokens {
		tokenMatched := false

		if strings.Contains(nameLower, token) {
			score += 10.0
			tokenMatched = true
		}
		if titleLower != "" && strings.Contains(titleLower, token) {
			score += 8.0
			tokenMatched = true
		}
		if summaryLower != "" && strings.Contains(summaryLower, token) {
			score += 4.0
			tokenMatched = true
		}

		for _, cat := range l.Categories {
			if strings.Contains(strings.ToLower(cat), token) {
				score += 6.0
				tokenMatched = true
				break
			}
		}

		for _, kw := range l.Keywords {
			if strings.Contains(strings.ToLower(kw), token) {
				score += 5.0
				tokenMatched = true
				break
			}
		}

		if tokenMatched {
			matchedFields = append(matchedFields, token)
		}
	}

	// Verification, GitHub stars, and source/slug quality bonus (only when the query matched).
	if score > 0 {
		switch l.VerificationSummary.Level {
		case "security_audited":
			score += 10.0
		case "signature_verified":
			score += 5.0
		}
		score += scoreSourceAndIDBoost(idLower, coreSlug, l.Kind, preferredKind)
		score += scoreStarsBoost(l.VerificationSummary.ScoreStars)
		if !strings.Contains(queryNorm, "test") && !strings.Contains(queryNorm, "hello") && looksLikeTestSpam(idLower, nameLower) {
			score -= 40.0
		}
		if score < 1.0 {
			score = 1.0
		}
	}

	return score, matchedFields
}

func scoreStarsBoost(stars int) float64 {
	if stars <= 0 {
		return 0
	}
	return math.Log10(float64(stars)+1) * 10.0
}

var flagshipNamespaces = []string{
	"io.github.github-", "io.github.github/", "com.github.",
	"io.github.modelcontextprotocol-", "io.github.modelcontextprotocol/",
	"io.github.microsoft-", "io.github.microsoft/", "com.microsoft.",
	"io.github.anthropics-", "io.github.anthropics/", "com.anthropic.",
	"io.github.openai-", "io.github.openai/", "com.openai.",
	"io.github.google-", "io.github.google/", "com.google.",
	"io.github.upstash-", "io.github.upstash/", "com.upstash.",
	"com.stripe.", "com.cloudflare.", "com.vercel.", "com.supabase.",
	"com.linear.", "com.notion.", "com.figma.", "com.atlassian.",
	"com.datadoghq.", "io.sentry.",
}

func isFlagshipNamespace(lid string) bool {
	for _, ns := range flagshipNamespaces {
		if strings.Contains(lid, ns) {
			return true
		}
	}
	return false
}

func detectKindIntent(tokens []string) domain.ListingKind {
	for _, t := range tokens {
		switch t {
		case "mcp", "mcps", "server", "servers":
			return domain.KindMCP
		case "skill", "skills":
			return domain.KindSkill
		case "plugin", "plugins":
			return domain.KindPlugin
		}
	}
	return ""
}

func scoreSourceAndIDBoost(lid, coreSlug string, kind, preferredKind domain.ListingKind) float64 {
	var bonus float64
	if strings.HasPrefix(lid, "mcp:builtin:mcp-registry:") {
		bonus += 25.0
	} else if strings.HasPrefix(lid, "skill:") {
		bonus += 15.0
	} else if strings.HasPrefix(lid, "mcp:feed:") {
		bonus -= 10.0
	}
	if preferredKind != "" {
		if kind == preferredKind {
			bonus += 45.0
		} else {
			bonus -= 20.0
		}
	}
	if coreSlug != "" && !strings.ContainsAny(coreSlug, " \t:") {
		if strings.HasSuffix(lid, ":"+coreSlug) ||
			strings.HasSuffix(lid, "/"+coreSlug) ||
			strings.HasSuffix(lid, "-"+coreSlug) ||
			strings.HasSuffix(lid, "-"+coreSlug+"-mcp") ||
			strings.HasSuffix(lid, "-"+coreSlug+"-mcp-server") ||
			strings.HasSuffix(lid, "/"+coreSlug+"-mcp") ||
			strings.HasSuffix(lid, "/"+coreSlug+"-mcp-server") ||
			strings.Contains(lid, "."+coreSlug+"-"+coreSlug) ||
			strings.Contains(lid, "."+coreSlug+"/"+coreSlug) {
			bonus += 20.0
		}
		if strings.Contains(lid, "."+coreSlug+"-") ||
			strings.Contains(lid, "."+coreSlug+"/") ||
			strings.Contains(lid, ":"+coreSlug+".") ||
			strings.Contains(lid, ":"+coreSlug+"/") ||
			strings.Contains(lid, ":"+coreSlug+"-") {
			bonus += 15.0
		}
	}
	if isFlagshipNamespace(lid) {
		bonus += 10.0
	}
	return bonus
}

var searchStopWords = map[string]bool{
	"a": true, "an": true, "and": true, "are": true, "as": true, "at": true,
	"be": true, "by": true, "can": true, "do": true, "find": true, "for": true,
	"from": true, "get": true, "give": true, "help": true, "how": true, "i": true,
	"in": true, "into": true, "is": true, "it": true, "let": true, "make": true,
	"me": true, "my": true, "need": true, "of": true, "on": true, "or": true,
	"show": true, "some": true, "that": true, "the": true, "to": true, "use": true,
	"using": true, "want": true, "with": true, "you": true, "your": true,
	"agent": true, "agents": true, "ai": true, "assistant": true,
	"mcp": true, "mcps": true, "plugin": true, "plugins": true,
	"server": true, "servers": true, "skill": true, "skills": true,
	"tool": true, "tools": true,
}

func filterSearchStopWords(tokens []string) []string {
	if len(tokens) <= 1 {
		return tokens
	}
	filtered := make([]string, 0, len(tokens))
	for _, t := range tokens {
		if !searchStopWords[t] {
			filtered = append(filtered, t)
		}
	}
	if len(filtered) > 0 {
		return filtered
	}
	return tokens
}

func looksLikeTestSpam(idLower, nameLower string) bool {
	for _, pat := range []string{"_test_mcp", "my_test", "-test_m", "badroobot", "smoke-test", "smoke_test", "hello-world", "hello_world"} {
		if strings.Contains(idLower, pat) || strings.Contains(nameLower, pat) {
			return true
		}
	}
	return false
}

func tokenize(text string) []string {
	f := func(c rune) bool {
		return !unicode.IsLetter(c) && !unicode.IsNumber(c)
	}
	words := strings.FieldsFunc(text, f)
	var tokens []string
	for _, w := range words {
		if len(w) > 0 {
			tokens = append(tokens, w)
		}
	}
	return tokens
}

// snapshot returns every indexed listing and version record, for building the
// on-disk index from a release that was just verified in memory.
func (idx *SearchIndex) snapshot() ([]*domain.Listing, []*domain.VersionRecord) {
	idx.mu.RLock()
	defer idx.mu.RUnlock()
	listings := make([]*domain.Listing, 0, len(idx.listings))
	for _, l := range idx.listings {
		listings = append(listings, l)
	}
	var versions []*domain.VersionRecord
	for _, recs := range idx.versions {
		versions = append(versions, recs...)
	}
	return listings, versions
}
