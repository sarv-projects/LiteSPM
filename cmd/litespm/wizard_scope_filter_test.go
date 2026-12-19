package main

import (
	"context"
	"reflect"
	"strings"
	"testing"

	"github.com/sarv-projects/litespm/internal/domain"
	"github.com/sarv-projects/litespm/internal/host"
)

// TestBuildInstallPlanDefaultFanOutFiltersIncompatibleScopeHosts verifies that
// when a caller does not explicitly pin --host (e.g. the interactive wizard
// with all 52 agents connected), hosts that lack a documented config path for
// the chosen scope (such as Ona for ScopeUser or user-only hosts for
// ScopeProject) are filtered into droppedHosts instead of deadlocking the
// entire install, while explicit --host selections still fail closed.
func TestBuildInstallPlanDefaultFanOutFiltersIncompatibleScopeHosts(t *testing.T) {
	pinHostScanHome(t)
	client, listing := remotePlanClient(t)

	// 1. Default fan-out on ScopeUser with claude-code (user-capable) and ona
	// (project-only): must keep claude-code and drop ona without failing.
	plan, drops, rpcErr := buildInstallPlan(
		context.Background(),
		client,
		listing.ID,
		"1.0.0",
		domain.ScopeUser,
		"",
		listing,
		&mcpInstallBinding{
			Hosts:         []string{"claude-code", "ona"},
			ExplicitHosts: false,
			Runtime:       remoteRuntime(),
		},
		nil,
	)
	if rpcErr != nil {
		t.Fatalf("expected default ScopeUser fan-out to filter project-only host, got error: %s", rpcErr.Message)
	}
	if plan == nil {
		t.Fatalf("expected non-nil plan")
	}
	if got, want := hostChangeIDs(plan), []string{"claude-code"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("plan targets = %v, want %v", got, want)
	}
	foundOnaDrop := false
	for _, d := range drops {
		if d.HostID == "ona" && strings.Contains(d.Reason, "project-scope") {
			foundOnaDrop = true
		}
	}
	if !foundOnaDrop {
		t.Fatalf("expected ona to be reported in droppedHosts, got %+v", drops)
	}

	// 2. Explicit --host ona on ScopeUser must still fail closed.
	_, _, explicitErr := buildInstallPlan(
		context.Background(),
		client,
		listing.ID,
		"1.0.0",
		domain.ScopeUser,
		"",
		listing,
		&mcpInstallBinding{
			Hosts:         []string{"ona"},
			ExplicitHosts: true,
			Runtime:       remoteRuntime(),
		},
		nil,
	)
	if explicitErr == nil || !strings.Contains(explicitErr.Message, "project-scope") {
		t.Fatalf("expected explicit --host ona on ScopeUser to refuse fail-closed, got %+v", explicitErr)
	}

	// 3. Default fan-out on ScopeProject with claude-code (project-capable) and
	// a user-only host (e.g. augment) must filter the user-only host instead of
	// deadlocking.
	var userOnlyID string
	for _, a := range host.ListAdapters() {
		if host.SupportsUserScope(a) && !host.SupportsProjectScope(a) {
			userOnlyID = a.Descriptor().HostID
			break
		}
	}
	if userOnlyID != "" {
		projPlan, projDrops, projErr := buildInstallPlan(
			context.Background(),
			client,
			listing.ID,
			"1.0.0",
			domain.ScopeProject,
			t.TempDir(),
			listing,
			&mcpInstallBinding{
				Hosts:         []string{"claude-code", userOnlyID},
				ExplicitHosts: false,
				Runtime:       remoteRuntime(),
			},
			nil,
		)
		if projErr != nil {
			t.Fatalf("expected default ScopeProject fan-out to filter user-only host %s, got error: %s", userOnlyID, projErr.Message)
		}
		if projPlan == nil {
			t.Fatalf("expected non-nil project plan")
		}
		if got, want := hostChangeIDs(projPlan), []string{"claude-code"}; !reflect.DeepEqual(got, want) {
			t.Fatalf("project plan targets = %v, want %v", got, want)
		}
		foundDrop := false
		for _, d := range projDrops {
			if d.HostID == userOnlyID && strings.Contains(d.Reason, "project-scope") {
				foundDrop = true
			}
		}
		if !foundDrop {
			t.Fatalf("expected %s in droppedHosts, got %+v", userOnlyID, projDrops)
		}
	}
}
