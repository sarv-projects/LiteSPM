package main

// install_skill.go routes catalog skill listings onto the same ledger- and
// policy-gated install path as `litespm skills add`.
//
// Skills are files, not package archives: there is no artifact to spool or
// CAS tree to stage, so the archive install engine has no role for them. The
// agent-facing marketplace install therefore branches by kind instead of
// packaging a synthetic archive, which is what the previous code did — it
// reported "Installed" for a locally generated SKILL.md that no upstream ever
// published.
//
// Kinds without an install path (MCP, plugin) fail closed with
// LPSM-ARTIFACT-UNAVAILABLE: the catalog does not carry artifact locators for
// them yet, and inventing a source would be the same lie in a new place.

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/sarv-projects/litespm/internal/config"
	"github.com/sarv-projects/litespm/internal/deployment"
	"github.com/sarv-projects/litespm/internal/domain"
	"github.com/sarv-projects/litespm/internal/lifecycle"
	"github.com/sarv-projects/litespm/internal/skills"
	"github.com/sarv-projects/litespm/internal/state"
)

// skillInstallOutcome is the honest result of a skill install: every
// destination directory that was written, the resolved source and revision,
// and the content digest recorded in the ledger.
type skillInstallOutcome struct {
	InstallID     string
	SkillName     string
	ListingID     string
	Version       string
	Scope         domain.InstallScope
	Source        string
	SourceRef     string
	ContentDigest string
	Destinations  []string
	LedgerEntries []skills.LedgerEntry
}

// installSkillFromListing installs one catalog skill listing. It fetches the
// source, discovers the skill (honouring a browse-URL subpath), plans copies
// into the selected agents' skill directories, writes them through the ledger,
// and records an InstallRecord so `list_installed` can see it.
//
// projectRoot and home are explicit so the target directories are computable
// and testable rather than read from the ambient process state here.
func installSkillFromListing(
	ctx context.Context,
	db *state.DB,
	dataRoot, projectRoot, home string,
	listing *domain.Listing,
	version string,
	scope domain.InstallScope,
	agents []string,
	plan *domain.InstallPlan,
) (*skillInstallOutcome, error) {
	if listing.Kind != domain.KindSkill {
		return nil, fmt.Errorf("installSkillFromListing: %s is kind %q, not skill", listing.ID, listing.Kind)
	}
	// Installability gate (Phase 0.1/T3): discovery-only rows are searchable
	// metadata with no verified source. Refuse unconditionally rather than
	// fetching an unproven URL.
	if !listing.IsInstallable() {
		return nil, domain.ErrNotInstallable(listing.ID,
			"this listing is discovery-only metadata with no verified source; no installable artifact was proven")
	}
	// Authorization gate: a skill install writes into agent trees, so it runs
	// only under a consumed approval for a recorded plan (see
	// install_authz.go). Checked before any network fetch.
	auth, authorized := installAuthorizationFrom(ctx)
	if !authorized {
		return nil, domain.ErrUnauthorized("skill.install",
			"no recorded plan and approval authorize this install; run `litespm install` or have a human approve the plan with `litespm approve <plan-id>`")
	}
	sourceURL := strings.TrimSpace(listing.Source.URL)
	if sourceURL == "" {
		return nil, domain.ErrArtifactUnavailable(listing.ID, "the listing carries no skill source URL")
	}

	src, err := skills.ParseSkillSource(sourceURL)
	if err != nil {
		return nil, domain.ErrArtifactUnavailable(listing.ID,
			fmt.Sprintf("skill source %q is not a usable repository reference: %v", sourceURL, err))
	}
	if !src.Git && src.Kind != "local" {
		return nil, domain.ErrArtifactUnavailable(listing.ID,
			fmt.Sprintf("skill source %q is not a git repository, so it cannot be fetched", sourceURL))
	}
	if warning := floatingSkillWarning(src.Pin); warning != "" {
		fmt.Fprintf(os.Stderr, "Warning: %s\n", warning)
		fmt.Fprintf(os.Stderr, "  To pin this skill yourself: litespm skills add %s@<full-commit-sha>\n", strings.TrimSuffix(strings.TrimPrefix(src.Display, "https://github.com/"), ".git"))
	}

	workRoot, cleanup, err := fetchSkillSourceTree(src)
	if err != nil {
		return nil, domain.ErrArtifactUnavailable(listing.ID, err.Error())
	}
	defer cleanup()

	observedRef := ""
	if src.Kind != "local" {
		observedRef = gitHeadCommit(workRoot)
	}

	scanRoot, err := resolveSkillScanRoot(workRoot, src.Subpath)
	if err != nil {
		return nil, domain.ErrArtifactUnavailable(listing.ID,
			fmt.Sprintf("invalid skill subpath %q: %v", src.Subpath, err))
	}
	found, err := discoverSkillsIncludingRoot(scanRoot)
	if err != nil {
		return nil, domain.ErrArtifactUnavailable(listing.ID,
			fmt.Sprintf("scanning %s: %v", src.Display, err))
	}
	if len(found) == 0 {
		return nil, domain.ErrArtifactUnavailable(listing.ID,
			fmt.Sprintf("no installable skill (SKILL.md with name and description) found in %s", src.Display))
	}

	selected, err := selectSkillForListing(found, listing)
	if err != nil {
		return nil, err
	}
	if _, err := scanAndGateDirectory(listing.ID, "skill", selected.Dir); err != nil {
		return nil, err
	}

	skillScope := "project"
	if scope == domain.ScopeUser {
		skillScope = "global"
	}

	// Every production caller passes the agent set the approved plan sealed, so
	// this copy lands in exactly the directories the human approved. The empty
	// list is a fallback for callers with no plan (unit tests): it means "the
	// agents detected now", which is also what the planner seals when the user
	// names no target.
	if len(agents) == 0 {
		for _, target := range skills.AgentTargets() {
			if skills.AgentInstalled(target, projectRoot, home) {
				agents = append(agents, target.ID)
			}
		}
	}
	if len(agents) == 0 {
		return nil, domain.ErrArtifactUnavailable(listing.ID,
			"no agent skill directories were detected on this machine; nothing to install into")
	}

	ops := skills.PlanInstall([]skills.DiscoveredSkill{selected}, agents, skillScope, projectRoot, home)
	if len(ops) == 0 {
		return nil, domain.ErrArtifactUnavailable(listing.ID,
			fmt.Sprintf("none of the selected agent hosts (%s) has a skill directory for %s scope", strings.Join(agents, ", "), scope))
	}
	// The approved plan sealed the directories this copy may use. Compare the
	// planned writes against that set: a relocated CODEX_HOME, a changed project
	// root or a hand-edited plan must fail closed here rather than redirect a
	// copy somewhere the approval never named.
	//
	// The plan is the CALLER'S document, handed over with the approval. It was
	// re-read from the database here, and a read that failed was treated as
	// "no plan, nothing to compare" — so the check was skipped exactly when
	// the plan could not be trusted. A missing plan is now a refusal, which
	// is what the MCP and plugin paths already do.
	if plan == nil {
		return nil, domain.ErrPlanStale(auth.PlanID,
			"no recorded plan seals the skill destinations, so there is nothing that could be written; re-run the install so a plan is approved for the agent you want")
	}
	dests, derr := skillDestinationsFromPlan(plan)
	if derr != nil {
		return nil, derr
	}
	if verr := verifySkillWriteRoots(dests, ops); verr != nil {
		return nil, verr
	}

	ledger, err := skills.OpenLedger(skills.LedgerPath(dataRoot))
	if err != nil {
		return nil, fmt.Errorf("open skill ledger: %w", err)
	}

	// The policy engine runs with its real tiers (capability grants from the
	// state database, the user's deny rules). Its "ask" is answered only by the
	// approval that was consumed for this install; there is no
	// "the request itself is the authorization" shortcut.
	checker, perr := skillInstallChecker(db, dataRoot, auth)
	if perr != nil {
		return nil, perr
	}
	installer := skills.NewInstaller(ledger, checker)
	if db == nil {
		return nil, fmt.Errorf("installing %s requires a state database", listing.ID)
	}

	// One unit (ARCH/33 §5): each skill copy registers its compensation (drop
	// the ledger row, then the directory it wrote), and every state row lands
	// in one SQLite transaction. A failure mid-way leaves neither half behind.
	txn := lifecycle.BeginInstall(ctx)
	defer txn.RollbackUnlessCommitted()

	journal, journalErr := lifecycle.BeginJournal(ctx, db,
		fmt.Sprintf("pending:%s:%s", listing.ID, safeInstallIDPart(version)))
	if journalErr != nil {
		return nil, journalErr
	}
	txn.AttachJournal(journal)

	outcome := &skillInstallOutcome{
		ListingID: listing.ID,
		Version:   version,
		Scope:     scope,
		Source:    src.Display,
		SourceRef: src.RecordedRef(observedRef),
	}
	for _, op := range ops {
		entry, err := installer.Install(ctx, skills.InstallRequest{
			Op:          op,
			Source:      src,
			Scope:       skillScope,
			ObservedRef: observedRef,
			Force:       skillForceFromPlan(plan),
			BackupRoot:  filepath.Join(dataRoot, "backups"),
		})
		if err != nil {
			return nil, errors.Join(fmt.Errorf("installing skill %s into %s: %w", op.SkillName, op.ToDir, err), txn.Rollback())
		}
		outcome.LedgerEntries = append(outcome.LedgerEntries, entry)
		outcome.Destinations = append(outcome.Destinations, entry.DestDir)
		written := entry
		txn.Undo(func(ctx context.Context) error { return undoSkillInstall(ledger, written) })
		if err := journal.RecordSkillWrite(ctx, entry.DestDir, entry.PreImageBackup,
			entry.PreImageDigest != "" || entry.PreImageBackup != "", entry.ContentDigest); err != nil {
			return nil, errors.Join(err, txn.Rollback())
		}
	}
	if len(outcome.LedgerEntries) > 0 {
		last := outcome.LedgerEntries[len(outcome.LedgerEntries)-1]
		outcome.SkillName = last.SkillName
		outcome.ContentDigest = last.ContentDigest
		outcome.SourceRef = last.SourceRef
	}

	now := time.Now().UTC()
	scopePart := string(scope)
	if scope == domain.ScopeProject && projectRoot != "" {
		scopePart = "project_" + shortDigest(domain.WorkspaceIDForProjectRoot(projectRoot))
	}
	outcome.InstallID = fmt.Sprintf("inst_%s_%s_%s", scopePart, safeInstallIDPart(listing.ID), shortDigest(outcome.ContentDigest))
	if err := journal.SetInstallID(ctx, outcome.InstallID); err != nil {
		return nil, errors.Join(err, txn.Rollback())
	}
	installPath := ""
	if len(outcome.Destinations) > 0 {
		installPath = outcome.Destinations[0]
	}
	// The workspace belongs to a project-scope install only. projectRoot is also
	// the agent-detection root for the planning above, so a non-empty value
	// here does not by itself mean the install is project-scoped: a user-scope
	// row keeps both fields empty rather than claiming a project it does not
	// belong to.
	workspaceID := ""
	recordRoot := ""
	if scope == domain.ScopeProject {
		workspaceID = domain.WorkspaceIDForProjectRoot(projectRoot)
		recordRoot = projectRoot
	}
	rec := &domain.InstallRecord{
		InstallID:   outcome.InstallID,
		ListingID:   listing.ID,
		Kind:        domain.KindSkill,
		Version:     version,
		TreeDigest:  outcome.ContentDigest,
		InstallPath: installPath,
		Scope:       scope,
		WorkspaceID: workspaceID,
		ProjectRoot: recordRoot,
		Status:      domain.InstallActive,
		InstalledAt: now,
		UpdatedAt:   now,
	}
	// S2/S4: install row, component row, and one deployment-ledger row per
	// written skill directory — one transaction. The row's post-image is the
	// directory's content digest (the same digest removal recomputes), and its
	// pre-image is "" because Install refuses a destination that already
	// exists: there was nothing there to replace.
	if err := db.WithTx(ctx, func(tx *sql.Tx) error {
		if err := db.SaveInstallExec(ctx, tx, rec); err != nil {
			return fmt.Errorf("record install %s: %w", outcome.InstallID, err)
		}
		if err := db.SaveInstallComponentExec(ctx, tx, &domain.InstallComponentRecord{
			InstallID:     outcome.InstallID,
			Kind:          domain.ComponentSkill,
			ComponentName: outcome.SkillName,
			Path:          installPath,
		}); err != nil {
			return fmt.Errorf("record the installed component: %w", err)
		}
		for i, dest := range outcome.Destinations {
			entry := outcome.LedgerEntries[i]
			m := lifecycle.OwnedWrite(outcome.InstallID, listing.ID,
				"skills-ledger", string(scope), dest, "skill-dir",
				"skills."+outcome.SkillName, entry.PreImageDigest, entry.ContentDigest, "", entry.PreImageBackup)
			if err := deployment.SaveMutationExec(ctx, tx, m); err != nil {
				return fmt.Errorf("record the deployment mutation for %s: %w", dest, err)
			}
		}
		if err := journal.CommitExec(ctx, tx); err != nil {
			return err
		}
		return nil
	}); err != nil {
		return nil, errors.Join(err, txn.Rollback())
	}
	if err := txn.Commit(); err != nil {
		return nil, err
	}
	return outcome, nil
}

// skillInstallChecker builds the policy checker a skill copy runs under: the
// engine with its real tiers (capability grants, the user's deny rules, the
// operator's defaults), where "ask" is answered only by the approval that was
// consumed for this install. Shared by the standalone skill path and the
// plugin path, so the two cannot disagree about what authorization a copy
// needs.
func skillInstallChecker(db *state.DB, dataRoot string, auth installAuthorization) (skills.PolicyChecker, error) {
	cfg, err := config.LoadCurrentConfig()
	if err != nil {
		return nil, fmt.Errorf("load config: %w", err)
	}
	engine, err := newPolicyEngine(db, dataRoot, policyDefaultsFrom(cfg))
	if err != nil {
		return nil, fmt.Errorf("load policy: %w", err)
	}
	return enginePolicyChecker(engine, func(askCtx context.Context, _ skills.PolicyRequest, detail string) bool {
		got, ok := installAuthorizationFrom(askCtx)
		if !ok || got.ApprovalID != auth.ApprovalID {
			fmt.Fprintf(os.Stderr, "Policy: skill writes require approval (%s); no consumed approval for this install.\n", detail)
			return false
		}
		return true
	}), nil
}

// undoSkillInstall rolls one skill copy back: the ledger row this install
// recorded goes first (the ledger must never describe files that are gone),
// then the directory itself. DeleteDest refuses a row whose digest no longer
// matches what this install wrote, so a directory the user reached during the
// install is reported, not swept away.
func undoSkillInstall(ledger *skills.Ledger, e skills.LedgerEntry) error {
	if ledger == nil {
		return fmt.Errorf("skill rollback: no ledger")
	}
	if err := ledger.DeleteDest(e.DestDir, e.ContentDigest); err != nil {
		return err
	}
	if err := os.RemoveAll(e.DestDir); err != nil && !os.IsNotExist(err) {
		return fmt.Errorf("removing skill directory %s: %w", e.DestDir, err)
	}
	if e.PreImageBackup != "" {
		if err := os.Rename(e.PreImageBackup, e.DestDir); err != nil {
			if !isCrossDeviceError(err) {
				return fmt.Errorf("restoring skill backup %s: %w", e.PreImageBackup, err)
			}
			if cerr := skills.CopySkillDir(e.PreImageBackup, e.DestDir); cerr != nil {
				return fmt.Errorf("restoring skill backup %s to %s across filesystems: %w", e.PreImageBackup, e.DestDir, cerr)
			}
			_ = os.RemoveAll(e.PreImageBackup)
		}
	}
	return nil
}

// selectSkillForListing picks the discovered skill that matches the listing
// name. A source scoped to a single skill directory is unambiguous even when
// the catalog name differs in punctuation.
func selectSkillForListing(found []skills.DiscoveredSkill, listing *domain.Listing) (skills.DiscoveredSkill, error) {
	want, _ := skills.SanitizeSkillName(listing.Name)
	for _, f := range found {
		if name, err := skills.SanitizeSkillName(f.Pkg.Name); err == nil && name == want {
			return f, nil
		}
	}
	if len(found) == 1 {
		return found[0], nil
	}
	names := make([]string, 0, len(found))
	for _, f := range found {
		names = append(names, f.Pkg.Name)
	}
	return skills.DiscoveredSkill{}, domain.ErrArtifactUnavailable(listing.ID,
		fmt.Sprintf("skill %q was not found in the source; available skills: %s", listing.Name, strings.Join(names, ", ")))
}

// safeInstallIDPart mirrors the install engine's id sanitization so both paths
// produce ids of the same shape.
func safeInstallIDPart(s string) string {
	return strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-' {
			return r
		}
		return '_'
	}, s)
}

// shortDigest renders the first 8 hex characters of a sha256: digest, or
// "nodigest" when none was captured.
func shortDigest(digest string) string {
	hex := strings.TrimPrefix(digest, "sha256:")
	if len(hex) > 8 {
		hex = hex[:8]
	}
	if hex == "" {
		return "nodigest"
	}
	return hex
}

// floatingSkillWarning returns a clear warning when a catalog skill points at
// a branch rather than an immutable commit. The bytes installed today can
// change on the next update; the warning is emitted before any fetch or write.
func floatingSkillWarning(pin string) string {
	p := strings.TrimSpace(pin)
	if p == "" {
		return "the skill source has no fixed revision; a later update can change the installed files"
	}
	if len(p) == 40 && isHexString(p) {
		return ""
	}
	switch strings.ToLower(p) {
	case "main", "master", "head":
		return "this skill comes from the floating branch '" + p + "', not a pinned commit; a later update can change the installed files"
	default:
		return "this skill uses revision '" + p + "', which is not a full commit hash; a later update can change the installed files"
	}
}

func isHexString(s string) bool {
	for _, c := range s {
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') && (c < 'A' || c > 'F') {
			return false
		}
	}
	return true
}

// printSkillInstall reports a completed skill install in the same shape as the
// other lifecycle commands: what was written, where, from which source, and at
// which revision. It claims nothing beyond what the ledger recorded.
func printSkillInstall(outcome *skillInstallOutcome) {
	if terminalUIAvailable(os.Stdin, os.Stdout) {
		home := userHome()
		lines := []string{uiKV("from", outcome.Source), uiKV("scope", string(outcome.Scope))}
		if outcome.SourceRef != "" {
			lines[0] += uiDim.Render("  @ " + outcome.SourceRef)
		}
		for _, dest := range outcome.Destinations {
			lines = append(lines, uiKV("wrote", shortHome(dest, home)))
		}
		lines = append(lines, uiKV("install id", outcome.InstallID), uiKV("undo", "litespm install remove "+outcome.InstallID))
		fmt.Println()
		fmt.Println(uiCard(os.Stdout, "ok", "✓ Installed skill "+outcome.SkillName, lines,
			"Restart your agent so it picks the skill up."))
		return
	}
	fmt.Printf("✓ Installed skill %s\n", outcome.SkillName)
	fmt.Printf("  • Listing ID:  %s\n", outcome.ListingID)
	fmt.Printf("  • Install ID:  %s\n", outcome.InstallID)
	fmt.Printf("  • Version:     %s\n", outcome.Version)
	fmt.Printf("  • Scope:       %s\n", outcome.Scope)
	fmt.Printf("  • Source:      %s\n", outcome.Source)
	if outcome.SourceRef != "" {
		fmt.Printf("  • Revision:    %s\n", outcome.SourceRef)
	}
	if outcome.ContentDigest != "" {
		fmt.Printf("  • Digest:      %s\n", outcome.ContentDigest)
	}
	for _, dest := range outcome.Destinations {
		fmt.Printf("  • Written to:  %s\n", dest)
	}
}
