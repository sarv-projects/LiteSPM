package main

import (
	"context"
	"fmt"
	"io"
	"sort"
	"strings"

	"github.com/sarv-projects/litespm/internal/host"
)

// renderHostList prints every registered adapter with the config file it
// resolves on this machine, sorted by display name (case-insensitive).
func renderHostList(ctx context.Context, w io.Writer) {
	adapters := host.ListAdapters()
	sort.SliceStable(adapters, func(i, j int) bool {
		a, b := adapters[i].Descriptor(), adapters[j].Descriptor()
		an, bn := strings.ToLower(a.DisplayName), strings.ToLower(b.DisplayName)
		if an != bn {
			return an < bn
		}
		return a.HostID < b.HostID
	})
	fmt.Fprintf(w, "Registered Agent Host Adapters (%d):\n\n", len(adapters))
	rows := make([][]string, 0, len(adapters))
	for _, a := range adapters {
		d := a.Descriptor()
		rows = append(rows, []string{d.HostID, d.DisplayName, d.ConfigFormat, hostListConfigCell(ctx, a)})
	}
	writeTable(w, "", []string{"HOST ID", "DISPLAY NAME", "FORMAT", "CONFIG FILE"}, rows)
}

// hostListConfigCell is the real user-scope config path, home-relative, or the
// project file pattern for a host that only has a project-scope file.
func hostListConfigCell(ctx context.Context, a host.HostAdapter) string {
	loc := host.DescribeConfigLocation(ctx, a)
	switch {
	case loc.Unsupported != "":
		return "(" + loc.Unsupported + ")"
	case loc.ProjectOnly:
		return loc.ProjectPattern + " (project only)"
	default:
		return host.HomeRelative(loc.Path)
	}
}

// renderHostDetect prints which agent configs exist on this machine and whether
// LiteSPM's bridge is connected. By default only detected agents are shown;
// pass showAll=true (--all) to include missing/uninstalled agents too.
func renderHostDetect(ctx context.Context, w io.Writer, cwd string, showAll bool) int {
	fmt.Fprintln(w, "Scanning for installed agent configurations...")
	detected, err := host.DescribeDetection(ctx, cwd)
	if err != nil {
		fmt.Fprintf(w, "Detection error: %v\n", err)
		return 1
	}
	// Deterministic order: connected first, then config found, then CLI found,
	// then missing; alphabetical by HostID within each group.
	rank := func(idx int) int {
		v := detected[idx]
		switch {
		case v.Registered:
			return 0
		case v.Configured:
			return 1
		case v.BinaryPath != "":
			return 2
		default:
			return 3
		}
	}
	sort.SliceStable(detected, func(i, j int) bool {
		ri, rj := rank(i), rank(j)
		if ri != rj {
			return ri < rj
		}
		return detected[i].HostID < detected[j].HostID
	})

	rows := make([][]string, 0, len(detected))
	connected := 0
	missingCount := 0
	for _, v := range detected {
		isDetected := v.Configured || v.BinaryPath != "" || v.Registered
		if v.Registered {
			connected++
		}
		if !isDetected {
			missingCount++
			if !showAll {
				continue
			}
		}
		fileStatus := "missing"
		if v.Configured {
			fileStatus = "found"
		} else if v.BinaryPath != "" {
			fileStatus = "cli found"
		}
		bridge := "not linked"
		if v.Registered {
			bridge = "connected"
		}
		where := v.Path
		switch {
		case v.Note != "":
			where = v.Note
		case v.Project:
			where += " (project)"
		}
		if !v.Configured && v.BinaryPath != "" && where != "" {
			where += " (cli: " + v.BinaryPath + ")"
		}
		rows = append(rows, []string{v.HostID, fileStatus, bridge, where})
	}
	if len(rows) == 0 {
		fmt.Fprintf(w, "No installed agent configurations detected on this machine (%d supported).\n", len(detected))
		fmt.Fprintln(w, "Run `litespm host detect --all` to list all supported agents, or `litespm setup --agent <id>`.")
		return 0
	}
	writeTable(w, "", []string{"HOST ID", "CONFIG FILE", "BRIDGE", "CONFIG PATH"}, rows)
	fmt.Fprintln(w)
	fmt.Fprintln(w, "CONFIG FILE: whether the agent's config exists · BRIDGE: whether LiteSPM is connected")
	if !showAll && missingCount > 0 {
		fmt.Fprintf(w, "Showing %d detected agent(s) (%d connected; %d not installed). Pass --all to list all %d supported agents.\n",
			len(rows), connected, missingCount, len(detected))
	} else if connected == 0 {
		fmt.Fprintln(w, "Connect one: litespm setup --agent <id>")
	} else {
		fmt.Fprintf(w, "%d of %d agent(s) connected. Connect another: litespm setup --agent <id>\n", connected, len(detected))
	}
	if !showAll && missingCount > 0 {
		if connected == 0 {
			fmt.Fprintln(w, "Connect one: litespm setup --agent <id>")
		} else {
			fmt.Fprintln(w, "Connect another: litespm setup --agent <id>")
		}
	}
	return 0
}
