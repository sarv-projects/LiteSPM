package catalog

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/sarv-projects/litespm/internal/catalogbuild"
	"github.com/sarv-projects/litespm/internal/domain"
	"github.com/sarv-projects/litespm/internal/egress"
	"github.com/sarv-projects/litespm/internal/trust"
)

// SyncResult details the outcome of a catalog synchronization check.
type SyncResult struct {
	ReleaseID string `json:"releaseId"`
	Sequence  int    `json:"sequence"`
	ItemCount int    `json:"itemCount"`
	Updated   bool   `json:"updated"`
}

// Client manages downloading, verifying, caching, and searching static catalog releases.
//
// Trust notes (see ARCH/36 §4): releases are digest-pinned (SHA-256 pointer →
// manifest → files), so this client detects tampering and rollback/
// equivocation. Publisher authenticity comes from the Sigstore bundle the
// deploy publishes beside /v1/current.json (keyless, identity = this
// repository's release workflow): verified when present, always fatal when
// present-but-invalid, and absent-with-a-stated-fallback when the origin
// predates signing — unless LITESPM_REQUIRE_CATALOG_SIGNATURE=1. A full
// TUF root/timestamp/snapshot envelope remains DESIGNED, not shipped.
type Client struct {
	baseURL    string
	cacheDir   string
	httpClient *http.Client
	// shardClient carries the shard download budget: a shard is up to 20 MiB,
	// so it does not fit the metadata bound. See defaultShardTimeout.
	shardClient      *http.Client
	index            *SearchIndex
	currentReleaseID string
	currentSequence  int
	currentDigest    string
	mu               sync.RWMutex

	// disk is the on-disk FTS5 index for the current release. When set,
	// Search/GetListing/Count/VersionRecordFor read it and the in-memory
	// index stays empty, so no command loads the ~100 MB release.
	disk *diskIndex
	// progress, when set, is told how many release bytes have arrived.
	progress func(done, total int64)
	syncProg *syncProgress

	// pointerMod is the cached pointer's mtime when the disk index was
	// attached. A long-lived client (the daemon) re-checks it at most every
	// pointerRecheck, so a background sync's new release is picked up.
	pointerMod       time.Time
	pointerCheckedAt time.Time

	// bundleVerifier checks the Sigstore bundle the deploy publishes beside
	// /v1/current.json (B3). A nil field selects trust.BlobVerifier with the
	// release workflow's default identity; tests inject verdicts here rather
	// than stubbing a global.
	bundleVerifier *trust.BlobVerifier
}

// maxCatalogBodyBytes bounds catalog metadata HTTP bodies (ARCH/03 §5: 16 MiB
// per metadata response). Oversized bodies are refused, never truncated.
const maxCatalogBodyBytes = 16 << 20

// maxCatalogFileBytes bounds the manifest-sized listings/versions data files.
// A current real catalog can exceed the metadata cap; its manifest-declared
// byte size is still checked against this fixed upper bound before reading.
const maxCatalogFileBytes = 64 << 20

// defaultCatalogTimeout bounds one catalog HTTP exchange when no timeout is
// configured. It matches config.DefaultConfig's Network.Timeout, so a caller
// that never looks at configuration still gets the documented 30s.
const defaultCatalogTimeout = 30 * time.Second

// catalogRequestAttempts is how many times one catalog exchange is attempted
// when the failure is transient. A resolver blip or a dropped connection is
// not a policy decision, and the release tree is 54 MB across six shards: a
// sync that gave up on one timed-out lookup had to be started again from the
// first shard.
//
// The waits between attempts grow, because a resolver that timed out once
// usually times out again immediately after. The total stays inside the
// client's own budget (see doCatalogRequest), so a caller that asked for
// 100ms still gets a fetch that finishes in about 100ms.
const catalogRequestAttempts = 4

// catalogRetryBackoff is the wait before the second, third and fourth
// attempt.
var catalogRetryBackoff = []time.Duration{2 * time.Second, 6 * time.Second, 15 * time.Second}

// isTransientCatalogError reports whether a failed exchange is worth
// repeating.
//
// It is deliberately narrow: a refusal (the guard's policy answer), a
// non-200 status, and anything that is not a timeout or an explicitly
// retryable error is permanent, and repeating it would only hammer the
// origin. The error's own `retryable` flag is the signal for "this may pass".
func isTransientCatalogError(err error) bool {
	if err == nil {
		return false
	}
	var lpsmErr *domain.LPSMError
	if errors.As(err, &lpsmErr) {
		return lpsmErr.Retryable
	}
	var netErr net.Error
	if errors.As(err, &netErr) {
		return netErr.Timeout()
	}
	return false
}

// doCatalogRequest performs one catalog GET, repeating a transient failure a
// bounded number of times. The request carries no body, so it can be sent
// again unchanged; a non-transient failure is returned at once.
//
// The repeats happen *inside* the configured budget: the client's timeout is
// the bound on the whole exchange, not on each attempt. A caller that asked
// for 100ms gets a fetch that finishes in about 100ms, however many
// transient failures happen inside it.
func doCatalogRequest(ctx context.Context, client *http.Client, req *http.Request) (*http.Response, error) {
	var lastErr error
	var deadline time.Time
	if client.Timeout > 0 {
		deadline = time.Now().Add(client.Timeout)
	}
	for attempt := 1; attempt <= catalogRequestAttempts; attempt++ {
		if attempt > 1 {
			wait := catalogRetryBackoff[min(attempt-2, len(catalogRetryBackoff)-1)]
			if !deadline.IsZero() {
				remaining := time.Until(deadline)
				if remaining <= 0 {
					return nil, lastErr
				}
				if wait > remaining {
					wait = remaining
				}
			}
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(wait):
			}
		}
		resp, err := client.Do(req)
		if err == nil {
			return resp, nil
		}
		lastErr = err
		if !isTransientCatalogError(err) {
			return nil, err
		}
	}
	return nil, lastErr
}

// shardHTTPClient returns the client that carries the shard download budget.
// A client built as a struct literal (tests do) has no shard client, so it
// falls back to the general one rather than panicking.
func (c *Client) shardHTTPClient() *http.Client {
	if c.shardClient != nil {
		return c.shardClient
	}
	return c.httpClient
}

// defaultShardTimeout bounds ONE shard download when the caller did not
// configure a timeout.
//
// The metadata exchanges (the pointer, the manifest, a signature bundle) are
// kilobytes, and 30 seconds is generous for them. A shard is not: the
// release tree is split at 20 MiB because Cloudflare refuses a larger
// asset, so one shard is up to 20 MiB of JSON. On a slow or contended link
// that takes longer than 30 seconds and the sync fails with "context
// deadline exceeded" while the cache is left untouched — the 2026-10-19
// functional check hit exactly this on listings-0003.json. A bound too tight
// for the body it carries is not a safety property.
//
// An explicitly configured timeout (LITESPM_NETWORK_TIMEOUT_SEC, [network])
// still governs every exchange, shards included: the operator asked for it.
const defaultShardTimeout = 5 * time.Minute

// --- Egress guard -------------------------------------------------------
//
// The SSRF guard itself lives in internal/egress (shared with remote-MCP
// clients; a client package must not become the security library). Catalog
// keeps these thin, named delegation points so its call sites, tests, and
// behaviour are unchanged.

// catalogPolicy is the historical catalog egress posture: https-only with
// the loopback-http exception for hermetic test origins, at most 3 redirect
// hops, host-changing redirects allowed (CDN edges move — this is the one
// policy difference from remote MCP, which holds SameOriginRedirects),
// private destinations refused except the one configured literal host, no
// proxy, checked-IP dial.
func catalogPolicy(allowedPrivateHost string) egress.Policy {
	return egress.Policy{
		AllowLoopbackHTTP:   true,
		MaxRedirects:        3,
		SameOriginRedirects: false,
		AllowPrivate:        false,
		AllowedPrivateHost:  allowedPrivateHost,
		Timeout:             defaultCatalogTimeout,
		MaxBodyBytes:        maxCatalogBodyBytes,
	}
}

// NewClient creates a new catalog client with the default request timeout.
func NewClient(baseURL, cacheDir string, httpClient *http.Client) *Client {
	return NewClientWithTimeout(baseURL, cacheDir, 0, httpClient)
}

// NewClientWithTimeout creates a new catalog client whose transport is bounded
// by timeout — config.Network.Timeout (LITESPM_NETWORK_TIMEOUT_SEC) at the
// call sites that read configuration. timeout <= 0 selects
// defaultCatalogTimeout, so an unset knob cannot disable the bound. The
// timeout applies to the client LiteSPM builds; a caller-supplied httpClient
// keeps its configured timeout while receiving the catalog URL/redirect
// guards and, for net/http transports, the checked-IP dialer.
func NewClientWithTimeout(baseURL, cacheDir string, timeout time.Duration, httpClient *http.Client) *Client {
	// The shard budget is separate from the metadata budget, and only when
	// nobody configured one: a shard carries up to 20 MiB, and the default
	// metadata bound is not a bound that fits it.
	shardTimeout := timeout
	if shardTimeout <= 0 {
		shardTimeout = defaultShardTimeout
	}
	if httpClient == nil {
		httpClient = secureCatalogHTTPClient(timeout, baseURL)
		shardClient := secureCatalogHTTPClient(shardTimeout, baseURL)
		c := &Client{
			baseURL:     baseURL,
			cacheDir:    cacheDir,
			httpClient:  httpClient,
			shardClient: shardClient,
			index:       NewSearchIndex(),
		}
		// Open the cached release: the on-disk index when one matches it,
		// otherwise a full verified load that builds that index.
		_ = c.openCache()
		return c
	}
	// Do not mutate a caller-owned client: the catalog's redirect and
	// destination policy belongs to this client instance.
	clone := *httpClient
	callerRedirect := clone.CheckRedirect
	clone.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if err := catalogCheckRedirect(req, via); err != nil {
			return err
		}
		if callerRedirect != nil {
			return callerRedirect(req, via)
		}
		return nil
	}
	clone.Transport = guardedCatalogTransport(clone.Transport, configuredPrivateHost(baseURL))
	httpClient = &clone
	c := &Client{
		baseURL:    baseURL,
		cacheDir:   cacheDir,
		httpClient: httpClient,
		// A caller-owned client keeps its own timeout; the shard budget the
		// caller configured (or that client carries) governs the shards too.
		shardClient: httpClient,
		index:       NewSearchIndex(),
	}
	// Open the cached release: the on-disk index when one matches it,
	// otherwise a full verified load that builds that index.
	_ = c.openCache()
	return c
}

// secureCatalogHTTPClient builds the default catalog transport: a bounded
// timeout, at most 3 redirects, no downgrade, and dial-time public-address
// validation for every redirect target. An explicitly configured literal
// private base address remains available for private registries.
func secureCatalogHTTPClient(timeout time.Duration, baseURL string) *http.Client {
	if timeout <= 0 {
		timeout = defaultCatalogTimeout
	}
	return &http.Client{
		Timeout:       timeout,
		Transport:     guardedCatalogTransport(nil, configuredPrivateHost(baseURL)),
		CheckRedirect: catalogCheckRedirect,
	}
}

// guardedCatalogTransport delegates the guard to internal/egress: the inner
// transport is configured there (proxy off, DialTLSContext cleared,
// checked-IP dial) and wrapped with the catalog's request checks.
func guardedCatalogTransport(base http.RoundTripper, allowedPrivateHost string) http.RoundTripper {
	guard := egress.NewGuardedTransport(base, catalogPolicy(allowedPrivateHost))
	return catalogURLGuardTransport{base: guard.Base, guard: guard}
}

type catalogURLGuardTransport struct {
	// base is the configured inner transport (proxy disabled, DialTLSContext
	// cleared, checked-IP dial); kept as a field so tests can introspect it.
	base http.RoundTripper
	// guard carries the catalog policy applied to every request.
	guard egress.GuardedTransport
}

func (t catalogURLGuardTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	return t.guard.RoundTrip(req)
}

func configuredPrivateHost(raw string) string {
	return egress.ConfiguredPrivateHost(raw)
}

func catalogDialContext(allowedPrivateHost string) func(context.Context, string, string) (net.Conn, error) {
	return catalogDialContextWithLookup(allowedPrivateHost, net.DefaultResolver.LookupIPAddr)
}

func catalogDialContextWithLookup(allowedPrivateHost string, lookup egress.Lookup) func(context.Context, string, string) (net.Conn, error) {
	return egress.DialContextWithLookup(catalogPolicy(allowedPrivateHost), lookup)
}

// catalogIPIsPublic reports whether ip is a globally routable address. It
// delegates to the shared guard (the extracted rule now lives in
// internal/egress); retained as this package's named entry point.
func catalogIPIsPublic(ip net.IP) bool {
	return egress.IsPublicIP(ip)
}

// catalogCheckRedirect caps the chain at 3 hops and refuses a downgrade from
// https to http. Identical-origin is not required (CDN edges move), but a
// downgrade is never a CDN move — it is a strip.
func catalogCheckRedirect(req *http.Request, via []*http.Request) error {
	return egress.CheckRedirect(catalogPolicy(""), req, via)
}

func catalogCheckRedirectWithLookup(req *http.Request, via []*http.Request, lookup egress.Lookup) error {
	return egress.CheckRedirectWithLookup(catalogPolicy(""), req, via, lookup)
}

// checkCatalogURL enforces https-only for non-loopback hosts. Loopback http
// (127.0.0.0/8, ::1, localhost) stays allowed so hermetic httptest servers
// keep working; everything else must be https.
func checkCatalogURL(raw string) error {
	return egress.CheckURL(raw, catalogPolicy(""))
}

// readCatalogBody refuses oversized metadata bodies instead of truncating them
// into corrupt JSON.
func readCatalogBody(body io.Reader) ([]byte, error) {
	return readCatalogBodyLimit(body, maxCatalogBodyBytes)
}

func readCatalogBodyLimit(body io.Reader, limit int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("catalog response exceeds the %d byte limit", limit)
	}
	return data, nil
}

func readCatalogFileBody(body io.Reader, expectedSize int64) ([]byte, error) {
	if expectedSize < 0 || expectedSize > maxCatalogFileBytes {
		return nil, fmt.Errorf("catalog file size %d exceeds the %d byte limit", expectedSize, maxCatalogFileBytes)
	}
	data, err := readCatalogBodyLimit(body, expectedSize)
	if err != nil {
		return nil, err
	}
	if int64(len(data)) != expectedSize {
		return nil, fmt.Errorf("catalog file size mismatch: manifest declares %d bytes, received %d", expectedSize, len(data))
	}
	return data, nil
}

// openCache attaches the cached release without parsing it when it can: if the
// cached pointer validates and an index built for exactly that release and
// manifest digest exists, it is opened read-only. Otherwise the release is
// loaded and verified in full (LoadFromCache) and the index is built from the
// verified rows, so the next process opens it instead.
func (c *Client) openCache() error {
	if c.cacheDir == "" {
		return nil
	}
	current, err := readCachedPointer(c.cacheDir)
	if err != nil {
		return err
	}
	if d, derr := openDiskIndex(c.cacheDir, current); derr == nil {
		c.attachDisk(d, current)
		return nil
	}
	if err := c.LoadFromCache(); err != nil {
		return err
	}
	c.buildDiskFromMemory(current)
	return nil
}

func readCachedPointer(cacheDir string) (*catalogbuild.CurrentPointer, error) {
	data, err := os.ReadFile(filepath.Join(cacheDir, "v1", "current.json"))
	if err != nil {
		return nil, err
	}
	var current catalogbuild.CurrentPointer
	if err := json.Unmarshal(data, &current); err != nil {
		return nil, err
	}
	if err := validateCurrent(&current); err != nil {
		return nil, err
	}
	return &current, nil
}

func (c *Client) attachDisk(d *diskIndex, current *catalogbuild.CurrentPointer) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.disk != nil && c.disk != d {
		c.disk.close()
	}
	c.disk = d
	c.pointerMod = pointerModTime(c.cacheDir)
	c.pointerCheckedAt = time.Now()
	c.currentReleaseID = current.ReleaseID
	c.currentSequence = current.Sequence
	c.currentDigest = current.ManifestDigest
	// The rows live on disk now; drop the in-memory copy.
	c.index.Replace(nil, nil)
}

// buildDiskFromMemory writes the index from the verified in-memory rows and
// switches to it. A failure keeps the in-memory index: slower, never wrong.
func (c *Client) buildDiskFromMemory(current *catalogbuild.CurrentPointer) {
	listings, versions := c.index.snapshot()
	d, err := buildDiskIndex(c.cacheDir, current, listings, versions)
	if err != nil {
		return
	}
	c.attachDisk(d, current)
}

// Ready reports whether a release is loaded (from the index or in memory).
func (c *Client) Ready() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.disk != nil || c.index.Count() > 0
}

// SetProgress registers a callback told how many release bytes have arrived
// during Sync, against the manifest's total.
func (c *Client) SetProgress(fn func(done, total int64)) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.progress = fn
}

// LoadFromCache loads existing cached catalog files from disk into the in-memory search index.//
// The cache is re-verified on every load: the pointer must name a safe release
// and carry a digest that matches the cached manifest bytes, and the cached
// listings must match the manifest's entry. A corrupted or tampered cache
// therefore loads as an empty index (caller receives the error) instead of as
// poisoned search results.
func (c *Client) LoadFromCache() error {
	c.mu.Lock()
	defer c.mu.Unlock()

	currentPath := filepath.Join(c.cacheDir, "v1", "current.json")
	data, err := os.ReadFile(currentPath)
	if err != nil {
		return err
	}

	var current catalogbuild.CurrentPointer
	if err := json.Unmarshal(data, &current); err != nil {
		return err
	}
	if err := validateCurrent(&current); err != nil {
		return err
	}

	// The on-disk cache mirrors the remote tree exactly, so a cached release is
	// byte-identical to the served release and there is only one path convention
	// to reason about. Release files live under /v1/ because /v1/current.json
	// names them (see internal/catalogbuild/compiler.go and ARCH/18 §2).
	releaseDir := filepath.Join(c.cacheDir, "v1", "releases", current.ReleaseID)

	manifestData, err := os.ReadFile(filepath.Join(releaseDir, "manifest.json"))
	if err != nil {
		return err
	}
	if actual := domain.ComputeBytesDigest(manifestData); actual != current.ManifestDigest {
		return domain.ErrChecksumMismatch(current.ManifestDigest, actual)
	}
	var manifest catalogbuild.ReleaseManifest
	if err := json.Unmarshal(manifestData, &manifest); err != nil {
		return err
	}
	listingNames, err := releaseShardNames(&manifest, "listings")
	if err != nil {
		return err
	}
	listings, listingsData, err := decodeShards[*domain.Listing](listingNames, &manifest, func(name string, size int64) ([]byte, error) {
		return os.ReadFile(filepath.Join(releaseDir, name))
	})
	if err != nil {
		return err
	}

	versionNames, err := releaseShardNames(&manifest, "versions")
	if err != nil {
		return err
	}
	versions, versionsData, err := decodeShards[*domain.VersionRecord](versionNames, &manifest, func(name string, size int64) ([]byte, error) {
		return os.ReadFile(filepath.Join(releaseDir, name))
	})
	if err != nil {
		return err
	}
	// The manifest's contentDigest pins the listings+versions pair as one
	// unit, so a cache whose files were rewritten while keeping every per-file
	// digest consistent is still refused. With shards it covers the ordered
	// concatenation, which is the same content in more files.
	if actual := catalogbuild.ContentDigestOf(concatenate(listingsData), concatenate(versionsData)); actual != manifest.ContentDigest {
		return domain.ErrChecksumMismatch(manifest.ContentDigest, actual)
	}

	if c.disk != nil {
		c.disk.close()
		c.disk = nil
	}
	c.index.Replace(listings, versions)
	c.currentReleaseID = current.ReleaseID
	c.currentSequence = current.Sequence
	c.currentDigest = current.ManifestDigest

	return nil
}

// validateCurrent enforces the pointer contract before its contents are used:
// a supported schema version, a path-safe release id (the id becomes a URL
// segment and a cache directory), and a manifest digest to anchor the rest of
// the release. It runs for both fetched and cached pointers.
func validateCurrent(current *catalogbuild.CurrentPointer) error {
	if current.SchemaVersion != catalogbuild.CurrentPointerSchemaVersion {
		return fmt.Errorf("current.json schemaVersion %d is not supported (want %d)",
			current.SchemaVersion, catalogbuild.CurrentPointerSchemaVersion)
	}
	if err := domain.ValidateReleaseID(current.ReleaseID); err != nil {
		return fmt.Errorf("current.json names an unsafe release id: %w", err)
	}
	if !domain.RegexDigest.MatchString(current.ManifestDigest) {
		return fmt.Errorf("current.json manifestDigest %q is not a sha256 digest", current.ManifestDigest)
	}
	return nil
}

// FetchCurrent retrieves the /v1/current.json release pointer from the remote registry or local cache.
func (c *Client) FetchCurrent(ctx context.Context) (*catalogbuild.CurrentPointer, error) {
	current, _, err := c.fetchCurrent(ctx)
	return current, err
}

// verifyCurrentSignature checks the origin's Sigstore bundle over the bytes
// just fetched for /v1/current.json.
//
// Failure semantics (B3):
//   - a bundle that is published and does not verify ALWAYS fails — that is
//     the attack signal;
//   - an origin that publishes no bundle may proceed on the digest chain
//     alone (TLS + rollback/equivocation guards still apply), stated in the
//     docs rather than silently passed as "verified";
//   - LITESPM_REQUIRE_CATALOG_SIGNATURE=1 makes absence, unreachability, or
//     unavailable Sigstore trust material a hard refusal.
func (c *Client) verifyCurrentSignature(ctx context.Context, currentRaw []byte) error {
	required := catalogSignatureRequired()
	bundleURL := fmt.Sprintf("%s/v1/current.json%s", c.baseURL, trust.DefaultBundleSuffix)

	bundle, present, err := c.fetchSignatureBundle(ctx, bundleURL)
	if err != nil {
		// The signature could not be fetched while the pointer could: the
		// origin is behaving inconsistently. Unrequired mode continues on
		// the digest chain; required mode fails closed.
		if required {
			return fmt.Errorf("catalog signature required but %s could not be fetched: %w", bundleURL, err)
		}
		return nil
	}
	if !present {
		if required {
			return fmt.Errorf("catalog signature required but %s is not published by this origin; refusing unsigned catalog sync", bundleURL)
		}
		return nil
	}

	// Verify the pointer bytes against the bundle on disk (BlobVerifier reads
	// files). A scratch directory keeps the cache dir clean of them.
	scratch, err := os.MkdirTemp("", "litespm-catalog-verify-*")
	if err != nil {
		if required {
			return fmt.Errorf("prepare signature verification: %w", err)
		}
		return nil
	}
	defer func() { _ = os.RemoveAll(scratch) }()

	pointerPath := filepath.Join(scratch, "current.json")
	bundlePath := filepath.Join(scratch, "current.json"+trust.DefaultBundleSuffix)
	if err := os.WriteFile(pointerPath, currentRaw, 0o600); err != nil {
		if required {
			return fmt.Errorf("stage catalog pointer for verification: %w", err)
		}
		return nil
	}
	if err := os.WriteFile(bundlePath, bundle, 0o600); err != nil {
		if required {
			return fmt.Errorf("stage catalog signature for verification: %w", err)
		}
		return nil
	}

	v := c.bundleVerifier
	if v == nil {
		v = &trust.BlobVerifier{}
	}
	verdict := v.VerifyBundle(ctx, pointerPath, bundlePath)
	switch verdict.Result {
	case trust.ResultVerified:
		return nil
	case trust.ResultFailed:
		// Always fatal, required or not.
		return fmt.Errorf("catalog signature verification FAILED for /v1/current.json: %s — refusing to sync", verdict.Detail)
	default: // unavailable
		if required {
			return fmt.Errorf("catalog signature verification unavailable (%s) and LITESPM_REQUIRE_CATALOG_SIGNATURE is set; refusing unsigned catalog sync", verdict.Detail)
		}
		return nil
	}
}

// fetchSignatureBundle retrieves the origin's bundle for the pointer.
// 404/410 means "not published" (present=false); any other non-200 is an
// error the caller decides how to treat.
func (c *Client) fetchSignatureBundle(ctx context.Context, bundleURL string) ([]byte, bool, error) {
	if err := checkCatalogURL(bundleURL); err != nil {
		return nil, false, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, bundleURL, nil)
	if err != nil {
		return nil, false, err
	}
	resp, err := doCatalogRequest(ctx, c.httpClient, req)
	if err != nil {
		return nil, false, err
	}
	defer resp.Body.Close()

	switch resp.StatusCode {
	case http.StatusOK:
		body, err := readCatalogBody(resp.Body)
		if err != nil {
			return nil, false, err
		}
		return body, true, nil
	case http.StatusNotFound, http.StatusGone:
		return nil, false, nil
	default:
		return nil, false, fmt.Errorf("server returned status %d for %s", resp.StatusCode, bundleURL)
	}
}

// catalogSignatureRequired reports whether the operator demanded signed
// catalog syncs. An unrecognized value is "not required": a typo must not
// brick sync, while a published-but-invalid signature still always fails.
func catalogSignatureRequired() bool {
	switch strings.TrimSpace(strings.ToLower(os.Getenv("LITESPM_REQUIRE_CATALOG_SIGNATURE"))) {
	case "1", "true", "yes":
		return true
	}
	return false
}

// fetchCurrent fetches the pointer and retains the served bytes.
func (c *Client) fetchCurrent(ctx context.Context) (*catalogbuild.CurrentPointer, []byte, error) {
	fetchURL := fmt.Sprintf("%s/v1/current.json", c.baseURL)
	if err := checkCatalogURL(fetchURL); err != nil {
		return nil, nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fetchURL, nil)
	if err != nil {
		return nil, nil, err
	}

	resp, err := doCatalogRequest(ctx, c.httpClient, req)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to fetch /v1/current.json: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, nil, fmt.Errorf("server returned status %d for %s", resp.StatusCode, fetchURL)
	}

	body, err := readCatalogBody(resp.Body)
	if err != nil {
		return nil, nil, err
	}

	var current catalogbuild.CurrentPointer
	if err := json.Unmarshal(body, &current); err != nil {
		return nil, nil, fmt.Errorf("failed to parse current.json: %w", err)
	}
	if err := validateCurrent(&current); err != nil {
		return nil, nil, err
	}

	return &current, body, nil
}

// FetchManifest retrieves and verifies the root manifest for a specific release.
func (c *Client) FetchManifest(ctx context.Context, releaseID string) (*catalogbuild.ReleaseManifest, error) {
	manifest, _, err := c.fetchManifest(ctx, releaseID)
	return manifest, err
}

// fetchManifest fetches the manifest and retains the served bytes; the
// pointer's digest is computed over exactly these bytes.
func (c *Client) fetchManifest(ctx context.Context, releaseID string) (*catalogbuild.ReleaseManifest, []byte, error) {
	if err := domain.ValidateReleaseID(releaseID); err != nil {
		return nil, nil, fmt.Errorf("refusing to fetch manifest for unsafe release id: %w", err)
	}
	fetchURL := fmt.Sprintf("%s/v1/releases/%s/manifest.json", c.baseURL, releaseID)
	if err := checkCatalogURL(fetchURL); err != nil {
		return nil, nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fetchURL, nil)
	if err != nil {
		return nil, nil, err
	}

	resp, err := doCatalogRequest(ctx, c.httpClient, req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, nil, fmt.Errorf("failed to fetch manifest: status %d", resp.StatusCode)
	}

	body, err := readCatalogBody(resp.Body)
	if err != nil {
		return nil, nil, err
	}

	var manifest catalogbuild.ReleaseManifest
	if err := json.Unmarshal(body, &manifest); err != nil {
		return nil, nil, fmt.Errorf("failed to unmarshal manifest.json: %w", err)
	}

	return &manifest, body, nil
}

// FetchListings downloads listings.json and validates its SHA-256 against the manifest.
func (c *Client) FetchListings(ctx context.Context, releaseID string, manifest *catalogbuild.ReleaseManifest) ([]*domain.Listing, error) {
	listings, _, err := c.fetchListings(ctx, releaseID, manifest)
	return listings, err
}

// releaseShardName reports whether name is one of the two shapes a release may
// publish for a base: the historical single file `<base>.json`, or a sharded
// `<base>-NNNN.json` (four or more zero-padded digits).
//
// The manifest is untrusted input: its file names become a URL path segment
// AND a cache file path (see Sync), so a name carrying a separator, a `..`
// element, or any other shape must never be used. Without this check a hostile
// origin escapes the cache directory — `listings-../../x` satisfies a bare
// prefix test and filepath.Join resolves the traversal into a real path.
func releaseShardName(base, name string) bool {
	if name == base+".json" {
		return true
	}
	suffix, ok := strings.CutPrefix(name, base+"-")
	if !ok {
		return false
	}
	index, ok := strings.CutSuffix(suffix, ".json")
	if !ok || len(index) < 4 {
		return false
	}
	for _, r := range index {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// releaseShardNames returns the manifest's entries for one base name in shard
// order. A release that fits in one file keeps the historical `<base>.json`
// name, so a client reads old and new releases through the same path; a sharded
// release is `<base>-0000.json`, `<base>-0001.json`, … ordered by name because
// the index is zero-padded.
//
// Every entry that claims the base's prefix must be a well-formed shard name: a
// manifest naming anything else under this prefix is refused as a whole (fail
// closed) rather than partially consumed, because the name would otherwise be
// written to disk as a cache file (see Sync and writeAtomicFile).
func releaseShardNames(manifest *catalogbuild.ReleaseManifest, base string) ([]string, error) {
	names := []string{}
	for name := range manifest.Files {
		if name != base+".json" && !strings.HasPrefix(name, base+"-") {
			continue
		}
		if !releaseShardName(base, name) {
			return nil, fmt.Errorf("manifest for %s names %q as a %s file, which is not a valid shard name (want %s.json or %s-NNNN.json)",
				manifest.ReleaseID, name, base, base, base)
		}
		names = append(names, name)
	}
	if len(names) == 0 {
		return nil, fmt.Errorf("manifest for %s has no %s entry", manifest.ReleaseID, base)
	}
	sort.Strings(names)
	return names, nil
}

// pathWithinDir reports whether path stays inside dir after lexical cleaning.
// Sync writes cache files under names the release manifest supplied, so this is
// a second, independent gate behind releaseShardName: it is deliberately
// lexical (a name is refused, never resolved), which keeps the check
// independent of whatever already exists on disk.
func pathWithinDir(dir, path string) bool {
	rel, err := filepath.Rel(dir, path)
	if err != nil || filepath.IsAbs(rel) {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// servedFile is one release file exactly as the origin served it. The cache
// persists these verbatim, so a cached release mirrors the origin file for file
// and LoadFromCache's per-file digest checks verify against the same manifest
// the pointer anchored.
type servedFile struct {
	name  string
	bytes []byte
}

// concatenate is the digest domain of ContentDigestOf: the ordered bytes of a
// release's content, however many files that content was split across.
func concatenate(files []servedFile) []byte {
	var out []byte
	for _, file := range files {
		out = append(out, file.bytes...)
	}
	return out
}

// decodeShards verifies every shard of one base name against the manifest and
// decodes it into a single row slice, returning the files as served.
func decodeShards[T any](
	names []string,
	manifest *catalogbuild.ReleaseManifest,
	read func(name string, size int64) ([]byte, error),
) ([]T, []servedFile, error) {
	var out []T
	var files []servedFile
	for _, name := range names {
		meta, ok := manifest.Files[name]
		if !ok {
			return nil, nil, fmt.Errorf("manifest for %s does not describe %s", manifest.ReleaseID, name)
		}
		raw, err := read(name, meta.Size)
		if err != nil {
			return nil, nil, err
		}
		if actual := domain.ComputeBytesDigest(raw); actual != meta.Digest {
			return nil, nil, domain.ErrChecksumMismatch(meta.Digest, actual)
		}
		var rows []T
		if err := json.Unmarshal(raw, &rows); err != nil {
			return nil, nil, fmt.Errorf("failed to unmarshal %s: %w", name, err)
		}
		out = append(out, rows...)
		files = append(files, servedFile{name: name, bytes: raw})
	}
	return out, files, nil
}

// fetchListings downloads a release's listings, verifies every shard against
// the manifest, and retains the served bytes for cache persistence.
func (c *Client) fetchListings(ctx context.Context, releaseID string, manifest *catalogbuild.ReleaseManifest) ([]*domain.Listing, []servedFile, error) {
	names, err := releaseShardNames(manifest, "listings")
	if err != nil {
		return nil, nil, err
	}
	if err := domain.ValidateReleaseID(releaseID); err != nil {
		return nil, nil, fmt.Errorf("refusing to fetch listings for unsafe release id: %w", err)
	}
	listings, files, err := decodeShards[*domain.Listing](names, manifest, func(name string, size int64) ([]byte, error) {
		fetchURL := fmt.Sprintf("%s/v1/releases/%s/%s", c.baseURL, releaseID, name)
		if err := checkCatalogURL(fetchURL); err != nil {
			return nil, err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, fetchURL, nil)
		if err != nil {
			return nil, err
		}
		resp, err := doCatalogRequest(ctx, c.shardHTTPClient(), req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("failed to download %s: status %d", name, resp.StatusCode)
		}
		return readCatalogFileBody(c.progressReader(resp.Body), size)
	})
	if err != nil {
		return nil, nil, err
	}
	return listings, files, nil
}

// FetchVersions downloads versions.json, verifies it against the manifest, and
// returns the parsed records.
//
// versions.json is where the release publishes each listing's components, and a
// component's runtime descriptor is the real launch line (`command`, `args`,
// `type`). Listings carry no launch line, so an installer that wants to actually
// start a server needs this file — which is why Sync caches it too.
func (c *Client) FetchVersions(ctx context.Context, releaseID string, manifest *catalogbuild.ReleaseManifest) ([]*domain.VersionRecord, error) {
	records, _, err := c.fetchVersions(ctx, releaseID, manifest)
	return records, err
}

func (c *Client) fetchVersions(ctx context.Context, releaseID string, manifest *catalogbuild.ReleaseManifest) ([]*domain.VersionRecord, []servedFile, error) {
	names, err := releaseShardNames(manifest, "versions")
	if err != nil {
		return nil, nil, err
	}
	if err := domain.ValidateReleaseID(releaseID); err != nil {
		return nil, nil, fmt.Errorf("refusing to fetch versions for unsafe release id: %w", err)
	}
	versions, files, err := decodeShards[*domain.VersionRecord](names, manifest, func(name string, size int64) ([]byte, error) {
		fetchURL := fmt.Sprintf("%s/v1/releases/%s/%s", c.baseURL, releaseID, name)
		if err := checkCatalogURL(fetchURL); err != nil {
			return nil, err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, fetchURL, nil)
		if err != nil {
			return nil, err
		}
		resp, err := doCatalogRequest(ctx, c.shardHTTPClient(), req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("failed to download %s: status %d", name, resp.StatusCode)
		}
		return readCatalogFileBody(c.progressReader(resp.Body), size)
	})
	if err != nil {
		return nil, nil, err
	}
	return versions, files, nil
}

// VersionRecordFor returns the published version record for a listing, if the
// catalog has been synced. Installers use it to read the runtime descriptor; a
// listing alone cannot start anything.
func (c *Client) VersionRecordFor(listingID, version string) (*domain.VersionRecord, error) {
	records := c.versionRecords(listingID)
	if len(records) == 0 {
		return nil, fmt.Errorf("no published version record for %s; run 'litespm catalog sync' first", listingID)
	}
	if version == "" || version == "latest" {
		return records[0], nil
	}
	for _, rec := range records {
		if rec.Version == version {
			return rec, nil
		}
	}
	return nil, fmt.Errorf("listing %s has no published version %q", listingID, version)
}

// RuntimeForListing returns the launch line for a listing, taken from the
// published version record: a stdio command, or -- for a remote (URL) row --
// the endpoint the client would connect to. It fails closed when the record
// declares neither, rather than letting an installer write a broken entry.
func (c *Client) RuntimeForListing(listingID, version string) (*domain.RuntimeDescriptor, error) {
	rec, err := c.VersionRecordFor(listingID, version)
	if err != nil {
		return nil, err
	}
	for _, component := range rec.Components {
		if component.Runtime == nil {
			continue
		}
		if strings.TrimSpace(component.Runtime.Command) == "" &&
			strings.TrimSpace(component.Runtime.Endpoint) == "" {
			continue
		}
		return component.Runtime, nil
	}
	return nil, fmt.Errorf("listing %s publishes no launch line (neither a command nor an endpoint) for version %s", listingID, rec.Version)
}

// Sync checks for remote catalog updates, verifies integrity, and updates the local cache and index.
func (c *Client) Sync(ctx context.Context) (*SyncResult, error) {
	current, currentRaw, err := c.fetchCurrent(ctx)
	if err != nil {
		return nil, err
	}

	// B3: authenticate the trust anchor before consuming any of it. The
	// digest chain below (pointer → manifest → files) proves integrity FROM
	// the pointer down; this signature proves who published the pointer
	// itself. It runs before the rollback/equivocation checks so a forged
	// pointer is rejected as forged first, not merely as stale.
	if err := c.verifyCurrentSignature(ctx, currentRaw); err != nil {
		return nil, err
	}

	c.mu.RLock()
	localSeq := c.currentSequence
	localRelease := c.currentReleaseID
	localDigest := c.currentDigest
	c.mu.RUnlock()

	// C1: sequence monotonicity. A remote pointer that moves backwards is a
	// rollback (freeze/downgrade); a remote pointer that reuses our sequence
	// number for different bytes is an equivocation. Both fail closed and
	// leave the cache untouched. Only an identical pointer is a no-op.
	if localSeq > 0 {
		switch {
		case current.Sequence < localSeq:
			return nil, domain.ErrCatalogRollback(localSeq, current.Sequence, localRelease, current.ReleaseID)
		case current.Sequence == localSeq:
			if current.ReleaseID == localRelease && current.ManifestDigest == localDigest {
				return &SyncResult{
					ReleaseID: current.ReleaseID,
					Sequence:  current.Sequence,
					ItemCount: c.Count(),
					Updated:   false,
				}, nil
			}
			return nil, domain.ErrCatalogEquivocation(current.Sequence, localRelease, current.ReleaseID, localDigest, current.ManifestDigest)
		}
	}

	// Download manifest; the served bytes are retained because the pointer's
	// digest is computed over exactly those bytes (a re-marshal would change
	// key order and formatting and fail the comparison).
	manifest, manifestRaw, err := c.fetchManifest(ctx, current.ReleaseID)
	if err != nil {
		return nil, err
	}

	// The pointer is the trust anchor for the whole release: without this
	// check a swapped manifest would be accepted as long as its own internal
	// digests were self-consistent.
	if actual := domain.ComputeBytesDigest(manifestRaw); actual != current.ManifestDigest {
		return nil, domain.ErrChecksumMismatch(current.ManifestDigest, actual)
	}
	c.startProgress(manifest)

	// Download listings
	listings, listingsRaw, err := c.fetchListings(ctx, current.ReleaseID, manifest)
	if err != nil {
		return nil, err
	}

	// Download versions: the launch line lives here, not in the listings.
	versions, versionsRaw, err := c.fetchVersions(ctx, current.ReleaseID, manifest)
	if err != nil {
		return nil, err
	}

	// The manifest's contentDigest pins the listings+versions pair as one
	// unit. Its per-file sizes and digests are checked above, but a rewrite
	// that fixed those entries would still be caught here, because the digest
	// is computed over the byte concatenation the compiler emitted.
	if got := catalogbuild.ContentDigestOf(concatenate(listingsRaw), concatenate(versionsRaw)); got != manifest.ContentDigest {
		return nil, domain.ErrChecksumMismatch(manifest.ContentDigest, got)
	}

	// Persist to local disk cache if cacheDir is set
	if c.cacheDir != "" {
		releaseDir := filepath.Join(c.cacheDir, "v1", "releases", current.ReleaseID)
		if err := os.MkdirAll(releaseDir, 0755); err != nil {
			return nil, fmt.Errorf("create catalog cache: %w", err)
		}

		// Served bytes are persisted verbatim so the cache mirrors the origin
		// byte for byte and LoadFromCache's digest checks verify against the
		// same manifest the pointer anchored. C4: each file lands via
		// temp+fsync+rename+fsync(parent), so a crash can never leave a
		// half-written manifest in place. The pointer goes last: it is the
		// commit marker LoadFromCache reads first, so an interrupted sync
		// leaves the previous cache as the consistent state.
		manifestPath := filepath.Join(releaseDir, "manifest.json")
		if err := writeAtomicFile(manifestPath, manifestRaw, 0644); err != nil {
			return nil, fmt.Errorf("persist catalog cache (%s): %w", manifestPath, err)
		}
		// Every file the origin served is written under the name the manifest
		// gives it, so a sharded release is cached as the same shards: the
		// cache is a mirror of the origin, not a re-serialization of it.
		for _, file := range append(append([]servedFile{}, listingsRaw...), versionsRaw...) {
			path := filepath.Join(releaseDir, file.name)
			if !pathWithinDir(releaseDir, path) {
				return nil, fmt.Errorf("refusing to persist catalog cache file %q outside %s", file.name, releaseDir)
			}
			if err := writeAtomicFile(path, file.bytes, 0644); err != nil {
				return nil, fmt.Errorf("persist catalog cache (%s): %w", path, err)
			}
		}
		pointerPath := filepath.Join(c.cacheDir, "v1", "current.json")
		if err := writeAtomicFile(pointerPath, currentRaw, 0644); err != nil {
			return nil, fmt.Errorf("persist catalog cache (%s): %w", pointerPath, err)
		}
	}

	// C2: update the in-memory index by atomic swap. The release was fully
	// verified above, so build nothing incrementally: a fresh index replaces
	// the old one, and listings withdrawn upstream disappear locally instead
	// of lingering via merge-retain.
	c.mu.Lock()
	if c.disk != nil {
		c.disk.close()
		c.disk = nil
	}
	c.index.Replace(listings, versions)
	c.currentReleaseID = current.ReleaseID
	c.currentSequence = current.Sequence
	c.currentDigest = current.ManifestDigest
	c.mu.Unlock()

	// Build the on-disk search index from the rows just verified, so every
	// later search opens it instead of parsing the release again. A failure
	// leaves the verified in-memory index in place.
	if c.cacheDir != "" {
		if d, err := buildDiskIndex(c.cacheDir, current, listings, versions); err == nil {
			c.attachDisk(d, current)
		}
	}

	return &SyncResult{
		ReleaseID: current.ReleaseID,
		Sequence:  current.Sequence,
		ItemCount: len(listings),
		Updated:   true,
	}, nil
}

// writeAtomicFile persists data via temp+fsync+rename+fsync(parent): the
// temp file is created in the destination directory (same filesystem),
// fsynced, renamed over the target, and the parent directory is fsynced so
// the rename itself is durable. A crash can leave the temp behind but never a
// half-written target.
func writeAtomicFile(path string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	// Best-effort cleanup on failure; a surviving temp is harmless.
	defer func() { _ = os.Remove(tmpName) }()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmpName, perm); err != nil {
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		return err
	}
	return fsyncParentDir(dir)
}

// fsyncParentDir fsyncs a directory so a just-completed rename is durable.
//
// On Windows this is a no-op by necessity, not by choice: FlushFileBuffers on
// a directory handle fails with ERROR_ACCESS_DENIED, so the POSIX pattern has
// no equivalent there. NTFS metadata durability does not depend on it the way
// ext4/APFS ordering does, and failing the whole sync over an unprovable
// durability nicety would break every catalog sync on Windows (it did — every
// persist died with "Access is denied").
func fsyncParentDir(dir string) error {
	if runtime.GOOS == "windows" {
		return nil
	}
	f, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer f.Close()
	return f.Sync()
}

// IndexListings indexes listings directly into the client's search index.
// It switches the client to the in-memory index (tests and deterministic
// consumers populate it this way).
func (c *Client) IndexListings(listings []*domain.Listing) {
	c.detachDisk()
	c.index.IndexListings(listings)
}

// IndexVersionRecords indexes published version records directly into the
// client's in-memory index. Production callers normally populate these via
// Sync; this mirrors IndexListings for deterministic consumers and tests.
func (c *Client) IndexVersionRecords(records []*domain.VersionRecord) {
	c.detachDisk()
	c.mu.Lock()
	defer c.mu.Unlock()
	c.index.IndexVersions(records)
}

func (c *Client) detachDisk() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.disk != nil {
		c.disk.close()
		c.disk = nil
	}
}

// pointerRecheck bounds how often a client stats the cached pointer.
const pointerRecheck = 30 * time.Second

func pointerModTime(cacheDir string) time.Time {
	info, err := os.Stat(filepath.Join(cacheDir, "v1", "current.json"))
	if err != nil {
		return time.Time{}
	}
	return info.ModTime()
}

// acquireDisk returns the attached disk index with an incremented reference
// count, reopening it when a newer release was synced since it was attached.
// Callers MUST call d.release() when done with a non-nil result so concurrent
// pointer refreshes cannot close the DB handle out from under active readers.
func (c *Client) acquireDisk() *diskIndex {
	c.mu.RLock()
	d, cacheDir, mod, checked := c.disk, c.cacheDir, c.pointerMod, c.pointerCheckedAt
	if d != nil && (cacheDir == "" || time.Since(checked) < pointerRecheck) {
		if d.acquire() {
			c.mu.RUnlock()
			return d
		}
		c.mu.RUnlock()
		return nil
	}
	c.mu.RUnlock()
	if d == nil {
		return nil
	}
	c.mu.Lock()
	c.pointerCheckedAt = time.Now()
	c.mu.Unlock()
	if now := pointerModTime(cacheDir); !now.IsZero() && !now.Equal(mod) {
		if current, err := readCachedPointer(cacheDir); err == nil {
			if nd, err := openDiskIndex(cacheDir, current); err == nil {
				c.attachDisk(nd, current)
			}
		}
	}
	c.mu.RLock()
	cur := c.disk
	if cur != nil && cur.acquire() {
		c.mu.RUnlock()
		return cur
	}
	c.mu.RUnlock()
	return nil
}

// fallBackToMemory is used when a disk query fails. It reopens the cache
// (the index for the current release, when one exists, e.g. after another
// process synced and pruned the old file), and otherwise loads and verifies
// the release in full, so a damaged index file can never return wrong rows.
func (c *Client) fallBackToMemory() {
	c.detachDisk()
	_ = c.openCache()
}

// Search queries the catalog: the on-disk index when attached, else memory.
func (c *Client) Search(query string, opts SearchOptions) []*SearchResult {
	for attempt := 0; attempt < 2; attempt++ {
		d := c.acquireDisk()
		if d == nil {
			break
		}
		res, err := d.search(query, opts)
		d.release()
		if err == nil {
			return res
		}
		c.fallBackToMemory()
	}
	return c.index.Search(query, opts)
}

// GetListing retrieves a listing by ID.
func (c *Client) GetListing(id string) (*domain.Listing, error) {
	for attempt := 0; attempt < 2; attempt++ {
		d := c.acquireDisk()
		if d == nil {
			break
		}
		l, ok, err := d.get(id)
		d.release()
		if err == nil {
			if !ok {
				return nil, domain.ErrNotFound("listing", id)
			}
			return l, nil
		}
		c.fallBackToMemory()
	}
	l, ok := c.index.Get(id)
	if !ok {
		return nil, domain.ErrNotFound("listing", id)
	}
	return l, nil
}

// Count returns the total number of indexed listings.
func (c *Client) Count() int {
	if d := c.acquireDisk(); d != nil {
		n := d.count
		d.release()
		return n
	}
	return c.index.Count()
}

// IsListingInstallable reports whether this build can install l, including
// pinned git-tree verification for plugins (excluding local-dir / unpinned).
func (c *Client) IsListingInstallable(l *domain.Listing) bool {
	if l == nil || !l.IsInstallable() {
		return false
	}
	if l.Kind != domain.KindPlugin {
		return true
	}
	for _, vr := range c.versionRecords(l.ID) {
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

// versionRecords returns a listing's records, newest first.
func (c *Client) versionRecords(listingID string) []*domain.VersionRecord {
	for attempt := 0; attempt < 2; attempt++ {
		d := c.acquireDisk()
		if d == nil {
			break
		}
		recs, err := d.versionRecords(listingID)
		d.release()
		if err == nil {
			return recs
		}
		c.fallBackToMemory()
	}
	return c.index.VersionRecords(listingID)
}
