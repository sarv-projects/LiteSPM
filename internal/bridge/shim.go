package bridge

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/sarv-projects/litespm/internal/buildinfo"
	"github.com/sarv-projects/litespm/internal/domain"
	"github.com/sarv-projects/litespm/internal/ipc"
)

// MCPTool defines a tool exposed to an MCP client.
type MCPTool struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	InputSchema json.RawMessage `json:"inputSchema"`
}

// MCPContent defines formatted content returned in a tool result.
type MCPContent struct {
	Type string `json:"type"` // "text"
	Text string `json:"text"`
}

// MCPToolResult defines the JSON-RPC response to a tools/call request.
type MCPToolResult struct {
	Content []MCPContent `json:"content"`
	IsError bool         `json:"isError,omitempty"`
}

// InstalledStatus represents runtime health.
type InstalledStatus string

const (
	StatusReady     InstalledStatus = "ready"      // ● Green
	StatusNeedsAuth InstalledStatus = "needs_auth" // 🟡 Yellow
	StatusDisabled  InstalledStatus = "disabled"   // ○ Grey
	// StatusUnknown is the absent/unobservable health state. It is deliberately
	// distinct from StatusDisabled: the daemon's tools.list does not health-check
	// installs, so it omits Status entirely, and a missing status must not be
	// rendered as "Stopped".
	StatusUnknown InstalledStatus = "unknown" // — Unknown
)

// CapabilityItem represents a capability summary across the 4 tabs.
type CapabilityItem struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Kind    string `json:"kind"` // mcp | skill | plugin
	Summary string `json:"summary"`
	// Scope is the install scope the item came from ("user" | "project"), so a
	// project install is distinguishable from a machine-wide one that happens
	// to share its name. Omitted for entries that are not installs (detected
	// external host tools).
	Scope      string          `json:"scope,omitempty"`
	Transport  string          `json:"transport,omitempty"`
	Status     InstalledStatus `json:"status,omitempty"`
	IsExternal bool            `json:"isExternal,omitempty"`
	Verified   bool            `json:"verified,omitempty"`
	StarCount  int             `json:"starCount,omitempty"`
	Triggers   []string        `json:"triggers,omitempty"`
}

// Shim serves the 13 canonical LiteSPM tools over standard input/output.
type Shim struct {
	client *ipc.Client
	hostID string
	// ProjectRoot is the project directory this shim runs in, forwarded as the
	// "projectRoot" selection key on the tools that read installs (list_installed,
	// load_skill, read_skill_resource). It only WIDENS what those tools can see —
	// user-scope installs are always visible, and an empty root simply leaves the
	// project scope out. It is a selection key, never an authorization boundary:
	// the daemon authenticates the peer by uid and only selects DB rows at this
	// path, it never reads the filesystem there.
	ProjectRoot string
	tools       []MCPTool
	reader      *bufio.Reader
	writer      io.Writer

	// pending delivers the daemon connection when it is still being made
	// (a cold daemon loads the whole catalog before it listens). The MCP
	// handshake is answered without it, so an agent never times out the
	// bridge; the first tool call waits for it instead.
	pending     <-chan *ipc.Client
	pendingMu   sync.Mutex
	pendingDone bool
}

// SetPendingClient hands the shim a daemon connection that is still being
// established. A nil value on the channel means the connection failed and
// the shim stays in standalone mode.
func (s *Shim) SetPendingClient(ch <-chan *ipc.Client) {
	s.pendingMu.Lock()
	s.pending = ch
	s.pendingDone = false
	s.pendingMu.Unlock()
}

// pendingClientWait bounds how long a tool call waits for a cold daemon.
const pendingClientWait = 90 * time.Second

func (s *Shim) awaitClient(ctx context.Context) {
	s.pendingMu.Lock()
	if s.client != nil || s.pending == nil || s.pendingDone {
		s.pendingMu.Unlock()
		return
	}
	ch := s.pending
	s.pendingMu.Unlock()

	timer := time.NewTimer(pendingClientWait)
	defer timer.Stop()
	select {
	case c, ok := <-ch:
		s.pendingMu.Lock()
		if !s.pendingDone {
			s.pendingDone = true
			if ok && c != nil {
				c.SetIdentity("bridge", s.hostID)
				s.client = c
			}
		}
		s.pendingMu.Unlock()
	case <-timer.C:
	case <-ctx.Done():
	}
}

// NewShim creates a new stdio Bridge shim.
func NewShim(hostID string, client *ipc.Client, in io.Reader, out io.Writer) *Shim {
	if in == nil {
		in = os.Stdin
	}
	if out == nil {
		out = os.Stdout
	}

	if client != nil {
		client.SetIdentity("bridge", hostID)
	}
	shim := &Shim{
		client: client,
		hostID: hostID,
		reader: bufio.NewReader(in),
		writer: out,
	}
	shim.initTools()
	return shim
}

func (s *Shim) initTools() {
	s.tools = []MCPTool{
		{
			Name:        "search_catalog",
			Description: "Search the global catalog for MCP servers, skills, and plugins.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"query":{"type":"string"},"kinds":{"type":"array","items":{"type":"string"}},"limit":{"type":"integer"}},"required":["query"]}`),
		},
		{
			Name:        "get_extension",
			Description: "Retrieve full details, versions, and verified publisher claim for a capability.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"id":{"type":"string"},"version":{"type":"string"}},"required":["id"]}`),
		},
		{
			Name:        "prepare_install",
			Description: "Preview an immutable InstallPlan (effects, permissions, requirements) before installing. allowPartial acknowledges a plugin installing only its portable components; without it such an install is refused with the classes it would skip.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"id":{"type":"string"},"version":{"type":"string"},"allowPartial":{"type":"boolean"}},"required":["id"]}`),
		},
		{
			Name:        "request_install",
			Description: "Execute an installation with a single-use human approval token (from `litespm approve`).",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"planId":{"type":"string"},"approvalToken":{"type":"string"}},"required":["planId"]}`),
		},
		{
			Name:        "list_installed",
			Description: "List all installed capabilities and read-only detected external host tools.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"kind":{"type":"string"},"enabled":{"type":"boolean"}}}`),
		},
		{
			Name:        "adopt_capability",
			Description: "Take ownership of an MCP server that is ALREADY in an agent's configuration, so LiteSPM manages it. The configuration file is NOT modified: the entry stays exactly as it is, and the ownership is reversible.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"name":{"type":"string"},"hostId":{"type":"string"},"scope":{"type":"string","enum":["user","project"]}},"required":["name","hostId"]}`),
		},
		{
			Name:        "search_capabilities",
			Description: "Search through discovered capabilities and tool functions across installed providers.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"query":{"type":"string"},"limit":{"type":"integer"}},"required":["query"]}`),
		},
		{
			Name:        "describe_capability",
			Description: "Inspect the input schema, declared effects, and identity binding for a specific capability.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"capabilityId":{"type":"string"}},"required":["capabilityId"]}`),
		},
		{
			Name:        "load_skill",
			Description: "Progressively load complete SKILL.md instruction workflow.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"skillId":{"type":"string"},"version":{"type":"string"}},"required":["skillId"]}`),
		},
		{
			Name:        "read_skill_resource",
			Description: "Read bounded supporting file/resource associated with an installed skill.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"skillId":{"type":"string"},"path":{"type":"string"}},"required":["skillId","path"]}`),
		},
		{
			Name:        "invoke_capability",
			Description: "Execute an installed capability tool under strict fail-closed policy evaluation.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"capabilityId":{"type":"string"},"arguments":{"type":"object"}},"required":["capabilityId","arguments"]}`),
		},
		{
			Name:        "get_invocation",
			Description: "Poll the status and logs of an active asynchronous tool invocation.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"invocationId":{"type":"string"}},"required":["invocationId"]}`),
		},
		{
			Name:        "cancel_invocation",
			Description: "Cancel an in-flight tool invocation.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"invocationId":{"type":"string"}},"required":["invocationId"]}`),
		},
	}
}

// Serve reads JSON-RPC requests from standard input and writes responses to standard output.
func (s *Shim) Serve(ctx context.Context) error {
	codec := ipc.NewLineDelimitedCodec(&readWriter{r: s.reader, w: s.writer})

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}

		req, err := codec.ReadRequest()
		if err != nil {
			if errors.Is(err, io.EOF) {
				return nil
			}
			if isJSONRPCParseError(err) {
				nullID := json.RawMessage("null")
				errResp := &ipc.Response{
					JSONRPC: "2.0",
					ID:      &nullID,
					Error: &ipc.RPCError{
						Code:    ipc.CodeParseError,
						Message: err.Error(),
					},
				}
				if writeErr := codec.WriteResponse(errResp); writeErr != nil {
					return fmt.Errorf("write error: %w", writeErr)
				}
				continue
			}
			return fmt.Errorf("read error: %w", err)
		}

		resp := s.HandleRequest(ctx, req)
		if resp != nil {
			if err := codec.WriteResponse(resp); err != nil {
				return fmt.Errorf("write error: %w", err)
			}
		}
	}
}

func isJSONRPCParseError(err error) bool {
	if err == nil {
		return false
	}
	var synErr *json.SyntaxError
	var typeErr *json.UnmarshalTypeError
	if errors.As(err, &synErr) || errors.As(err, &typeErr) {
		return true
	}
	msg := err.Error()
	return strings.Contains(msg, "malformed JSON-RPC") ||
		strings.Contains(msg, "unsupported JSON-RPC version") ||
		strings.Contains(msg, "message size exceeds limit")
}

// currentProtocolVersion is the newest MCP revision this bridge is written
// against.
const currentProtocolVersion = "2026-07-28"

// supportedProtocolVersions are the MCP revisions a client may ask for. The
// bridge's whole surface is `tools/list` and `tools/call`, which every one of
// these defines identically, so it is compatible with all of them.
//
// A bridge used to assert currentProtocolVersion regardless of what the client
// asked for. That is legal JSON-RPC but it broke real clients: OpenCode v2
// answers `Server's protocol version is not supported: 2026-07-28` and drops a
// server that would have worked. So the reply echoes a version the client
// named when we speak it, and falls back to our newest when it named one we do
// not (the client then decides, per the MCP negotiation rule).
// 2025-11-25 is not decoration: OpenCode v2's default ("legacy") mode speaks
// protocol revisions only up to it, and answered with a version it did not
// know got a real client to drop this bridge outright.
var supportedProtocolVersions = []string{"2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25", currentProtocolVersion}

func negotiatedProtocolVersion(params json.RawMessage) string {
	var init struct {
		ProtocolVersion string `json:"protocolVersion"`
	}
	if len(params) > 0 {
		_ = json.Unmarshal(params, &init)
	}
	for _, v := range supportedProtocolVersions {
		if v == init.ProtocolVersion {
			return v
		}
	}
	return currentProtocolVersion
}

// HandleRequest processes an incoming MCP request.
func (s *Shim) HandleRequest(ctx context.Context, req *ipc.Request) *ipc.Response {
	switch req.Method {
	case "initialize":
		capabilities := map[string]any{
			"tools":   map[string]any{},
			"prompts": map[string]any{},
		}
		result, _ := json.Marshal(map[string]any{
			"protocolVersion": negotiatedProtocolVersion(req.Params),
			"serverInfo": map[string]any{
				"name":    "litespm-bridge",
				"version": buildinfo.Version,
			},
			"capabilities": capabilities,
		})
		return &ipc.Response{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result:  result,
		}

	case "ping":
		// ping reports connection state truthfully in both modes: standalone
		// shims answer connected=false rather than pretending to be healthy.
		s.pendingMu.Lock()
		connected := s.client != nil
		s.pendingMu.Unlock()
		result, _ := json.Marshal(map[string]any{"connected": connected})
		return &ipc.Response{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result:  result,
		}

	case "initialized", "notifications/initialized":
		return nil // Notification; no response needed

	case "tools/list":
		result, _ := json.Marshal(map[string]any{
			"tools": s.tools,
		})
		return &ipc.Response{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result:  result,
		}

	case "prompts/list":
		result, _ := json.Marshal(map[string]any{
			"prompts": []map[string]any{{
				"name":        "marketplace",
				"title":       "LiteSPM Marketplace",
				"description": "Search, inspect, connect, and install/uninstall MCP servers, skills, and plugins from LiteSPM.",
				"arguments": []map[string]any{{
					"name":        "query",
					"description": "Optional search terms, such as github, postgres, or code review.",
					"required":    false,
				}},
			}},
		})
		return &ipc.Response{JSONRPC: "2.0", ID: req.ID, Result: result}

	case "prompts/get":
		var params struct {
			Name      string            `json:"name"`
			Arguments map[string]string `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &params); err != nil || params.Name != "marketplace" {
			if req.ID == nil {
				return nil
			}
			message := "unknown prompt; available prompt: marketplace"
			if err != nil {
				message = fmt.Sprintf("invalid prompts/get params: %v", err)
			}
			return &ipc.Response{JSONRPC: "2.0", ID: req.ID, Error: &ipc.RPCError{
				Code: ipc.CodeInvalidParams, Message: message,
			}}
		}
		query := strings.TrimSpace(params.Arguments["query"])
		if runes := []rune(query); len(runes) > 240 {
			query = string(runes[:240])
		}
		result, _ := json.Marshal(map[string]any{
			"description": "Browse the LiteSPM capability catalog using the LiteSPM MCP tools.",
			"messages": []map[string]any{{
				"role": "user",
				"content": map[string]any{
					"type": "text",
					"text": marketplacePromptText(query),
				},
			}},
		})
		return &ipc.Response{JSONRPC: "2.0", ID: req.ID, Result: result}

	case "tools/call":
		var callParams struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &callParams); err != nil {
			if req.ID == nil {
				return nil
			}
			return &ipc.Response{JSONRPC: "2.0", ID: req.ID, Error: &ipc.RPCError{
				Code:    ipc.CodeInvalidParams,
				Message: fmt.Sprintf("invalid tools/call params: %v", err),
			}}
		}

		toolResult, rpcErr := s.dispatchTool(ctx, callParams.Name, callParams.Arguments)
		if req.ID == nil {
			return nil
		}
		if rpcErr != nil {
			return &ipc.Response{JSONRPC: "2.0", ID: req.ID, Error: rpcErr}
		}
		resBytes, _ := json.Marshal(toolResult)
		return &ipc.Response{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result:  resBytes,
		}

	default:
		if req.ID == nil {
			return nil // Notification; never return error response to ID-less notifications
		}
		return &ipc.Response{
			JSONRPC: "2.0",
			ID:      req.ID,
			Error: &ipc.RPCError{
				Code:    ipc.CodeMethodNotFound,
				Message: fmt.Sprintf("method not found: %s", req.Method),
			},
		}
	}
}

func marketplacePromptText(query string) string {
	var b strings.Builder
	b.WriteString("You are browsing the LiteSPM marketplace through the connected LiteSPM MCP server. Call list_installed ONCE to see what capabilities and tools are already installed on this machine: it returns the whole inventory in one call. Do not call it again per kind; pass {\"kind\":\"mcp\"}, {\"kind\":\"skill\"} or {\"kind\":\"plugin\"} only when the user asks for that slice, and {\"enabled\":false} only to list disabled installs.\n\n")
	webURL := strings.TrimRight(os.Getenv("LITESPM_WEB_URL"), "/")
	if webURL == "" {
		webURL = "https://litespm-web.sarveshbh-2022.workers.dev"
	}
	fmt.Fprintf(&b, "This in-agent marketplace is a TEXT workflow: MCP prompts cannot render a popup, a panel, or a live search bar inside the agent. Do not launch a browser, computer-use, or any other GUI from this prompt, and do not ask the user for permission to do so. If the user wants the visual marketplace, tell them to run `litespm marketplace` or open %s/marketplace themselves - that page has four tabs (Skills, Plugins, MCP Servers, Installed) with a live search bar over the catalog, and its Installed tab reads the local ledger when the page is served by `litespm marketplace`.\n\n", webURL)
	if query != "" {
		fmt.Fprintf(&b, "Search for: %s\n\n", query)
	} else {
		b.WriteString("Ask what the user wants to find, or show a few useful catalog categories.\n\n")
	}
	b.WriteString("Use only the LiteSPM tools this server lists - search_catalog, get_extension, list_installed, prepare_install, request_install, adopt_capability and the rest. Never use browser or computer-use tools for this workflow.\n\n")
	b.WriteString("Use search_catalog to find listings in the LiteSPM catalog, and use get_extension to inspect details. If a requested capability is not in the local catalog, you can also search the web for its public repository or MCP server endpoint.\n\n")
	b.WriteString("For each result:\n")
	b.WriteString("- If it is ALREADY installed: clearly mark it as installed and offer an [Uninstall] action (calling `litespm install remove <id>` or `litespm skills remove <name>`).\n")
	b.WriteString("- If it is NOT installed: show its name, kind (MCP server, skill, or plugin), a concise description, and offer to [Install / Connect] it.\n\n")
	b.WriteString("To install, call prepare_install and show the plan, destinations, effects, and any warnings. Ask the user to approve that exact plan; only after approval call request_install with the planId and approvalToken returned by prepare_install. Never claim success until the tool confirms it. If the bridge reports that a capability cannot be installed, explain the reason and leave the machine unchanged.")
	return b.String()
}

// DispatchTool routes a tool call to the local daemon IPC client or handler.
// Malformed tool arguments come back as an error tool result; the stdio
// protocol path (HandleRequest) reports them as JSON-RPC -32602 instead.
func (s *Shim) DispatchTool(ctx context.Context, name string, args json.RawMessage) MCPToolResult {
	res, rpcErr := s.dispatchTool(ctx, name, args)
	if rpcErr != nil {
		return FormatErrorResult(domain.ErrInvalidIdentifier("arguments", rpcErr.Message))
	}
	return res
}

// decodeToolArgs unmarshals tool arguments into dst. Absent or null arguments
// are an empty object; anything else that is not valid for dst is an
// invalid-params error, never silently ignored.
func decodeToolArgs(tool string, args json.RawMessage, dst any) *ipc.RPCError {
	trimmed := bytes.TrimSpace(args)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return nil
	}
	if err := json.Unmarshal(trimmed, dst); err != nil {
		return &ipc.RPCError{
			Code:    ipc.CodeInvalidParams,
			Message: fmt.Sprintf("invalid arguments for tool %q: %v", tool, err),
		}
	}
	return nil
}

func (s *Shim) dispatchTool(ctx context.Context, name string, args json.RawMessage) (MCPToolResult, *ipc.RPCError) {
	if !s.knownTool(name) {
		return FormatErrorResult(domain.ErrNotFound("tool", name)), nil
	}
	s.awaitClient(ctx)
	if s.client == nil {
		// Standalone mode (no daemon connection): the shim holds no capability
		// data, so every tool fails closed with an explicit error instead of
		// fabricating success, statuses, or inventory.
		return standaloneError(name), nil
	}

	switch name {
	case "search_catalog":
		var req struct {
			Query string   `json:"query"`
			Kinds []string `json:"kinds,omitempty"`
			Limit int      `json:"limit,omitempty"`
		}
		if rpcErr := decodeToolArgs(name, args, &req); rpcErr != nil {
			return MCPToolResult{}, rpcErr
		}

		var resp struct {
			Count   int   `json:"count"`
			Results []any `json:"results"`
		}
		err := s.client.Call(ctx, "catalog.search", map[string]any{
			"query": req.Query,
			"kinds": req.Kinds,
			"limit": req.Limit,
		}, &resp)
		if err != nil {
			return FormatErrorResult(err), nil
		}
		outBytes, _ := json.MarshalIndent(resp, "", "  ")
		return MCPToolResult{Content: []MCPContent{{Type: "text", Text: string(outBytes)}}}, nil

	case "get_extension":
		var req struct {
			ID      string `json:"id"`
			Version string `json:"version,omitempty"`
		}
		if rpcErr := decodeToolArgs(name, args, &req); rpcErr != nil {
			return MCPToolResult{}, rpcErr
		}

		var resp any
		err := s.client.Call(ctx, "catalog.get_item", map[string]any{
			"id":      req.ID,
			"version": req.Version,
		}, &resp)
		if err != nil {
			return FormatErrorResult(err), nil
		}
		outBytes, _ := json.MarshalIndent(resp, "", "  ")
		return MCPToolResult{Content: []MCPContent{{Type: "text", Text: string(outBytes)}}}, nil

	case "prepare_install":
		var req struct {
			ID           string `json:"id"`
			Version      string `json:"version,omitempty"`
			AllowPartial bool   `json:"allowPartial,omitempty"`
		}
		if rpcErr := decodeToolArgs(name, args, &req); rpcErr != nil {
			return MCPToolResult{}, rpcErr
		}

		params := map[string]any{
			"id":      req.ID,
			"version": req.Version,
		}
		if req.AllowPartial {
			params["allowPartial"] = true
		}
		var resp any
		err := s.client.Call(ctx, "resolver.prepare_plan", params, &resp)
		if err != nil {
			return FormatErrorResult(err), nil
		}
		outBytes, _ := json.MarshalIndent(resp, "", "  ")
		return MCPToolResult{Content: []MCPContent{{Type: "text", Text: string(outBytes)}}}, nil

	case "request_install":
		var req struct {
			PlanID        string `json:"planId"`
			ApprovalToken string `json:"approvalToken,omitempty"`
		}
		if rpcErr := decodeToolArgs(name, args, &req); rpcErr != nil {
			return MCPToolResult{}, rpcErr
		}

		var resp any
		err := s.client.Call(ctx, "install.execute", map[string]any{
			"planId":        req.PlanID,
			"approvalToken": req.ApprovalToken,
		}, &resp)
		if err != nil {
			return FormatErrorResult(err), nil
		}
		outBytes, _ := json.MarshalIndent(resp, "", "  ")
		return MCPToolResult{Content: []MCPContent{{Type: "text", Text: string(outBytes)}}}, nil

	case "list_installed":
		// The schema advertises kind/enabled, so honor them here. Ignoring
		// them made `list_installed {kind:"skill"}` return every MCP entry
		// and every external duplicate, which read as a broken filter.
		var req struct {
			Kind    string `json:"kind,omitempty"`
			Enabled *bool  `json:"enabled,omitempty"`
		}
		if rpcErr := decodeToolArgs(name, args, &req); rpcErr != nil {
			return MCPToolResult{}, rpcErr
		}
		var resp struct {
			Count    int              `json:"count"`
			Installs []CapabilityItem `json:"installs"`
		}
		err := s.client.Call(ctx, "tools.list", s.projectParams(nil), &resp)
		if err != nil {
			return FormatErrorResult(err), nil
		}
		kind := strings.ToLower(strings.TrimSpace(req.Kind))
		filtered := resp.Installs[:0]
		for _, it := range resp.Installs {
			if kind != "" && strings.ToLower(it.Kind) != kind {
				continue
			}
			if req.Enabled != nil {
				disabled := it.Status == StatusDisabled
				if *req.Enabled == disabled {
					continue
				}
			}
			filtered = append(filtered, it)
		}
		return MCPToolResult{Content: []MCPContent{{Type: "text", Text: FormatInstalledPanel(filtered)}}}, nil

	case "adopt_capability":
		var req struct {
			Name   string `json:"name"`
			HostID string `json:"hostId"`
			Scope  string `json:"scope,omitempty"`
		}
		if rpcErr := decodeToolArgs(name, args, &req); rpcErr != nil {
			return MCPToolResult{}, rpcErr
		}
		params := map[string]any{
			"name":   req.Name,
			"hostId": req.HostID,
			"scope":  req.Scope,
		}
		// A project-scope adoption names the project the entry lives in. The
		// bridge knows it (it is the directory the agent was started in), so
		// it travels with the request rather than being guessed on the
		// daemon side.
		if strings.EqualFold(strings.TrimSpace(req.Scope), "project") && s.ProjectRoot != "" {
			params["workspace"] = s.ProjectRoot
		}
		var resp any
		err := s.client.Call(ctx, "adopt.execute", params, &resp)
		if err != nil {
			return FormatErrorResult(err), nil
		}
		outBytes, _ := json.MarshalIndent(resp, "", "  ")
		return MCPToolResult{Content: []MCPContent{{Type: "text", Text: string(outBytes)}}}, nil

	case "search_capabilities":
		var req struct {
			Query string `json:"query"`
			Limit int    `json:"limit,omitempty"`
		}
		if rpcErr := decodeToolArgs(name, args, &req); rpcErr != nil {
			return MCPToolResult{}, rpcErr
		}

		var resp any
		err := s.client.Call(ctx, "capabilities.search", map[string]any{
			"query": req.Query,
			"limit": req.Limit,
		}, &resp)
		if err != nil {
			return FormatErrorResult(err), nil
		}
		outBytes, _ := json.MarshalIndent(resp, "", "  ")
		return MCPToolResult{Content: []MCPContent{{Type: "text", Text: string(outBytes)}}}, nil

	case "describe_capability":
		var req struct {
			CapabilityID string `json:"capabilityId"`
		}
		if rpcErr := decodeToolArgs(name, args, &req); rpcErr != nil {
			return MCPToolResult{}, rpcErr
		}

		var resp any
		err := s.client.Call(ctx, "capabilities.describe", map[string]any{
			"capabilityId": req.CapabilityID,
		}, &resp)
		if err != nil {
			return FormatErrorResult(err), nil
		}
		outBytes, _ := json.MarshalIndent(resp, "", "  ")
		return MCPToolResult{Content: []MCPContent{{Type: "text", Text: string(outBytes)}}}, nil

	case "load_skill":
		var req struct {
			SkillID string `json:"skillId"`
			Version string `json:"version,omitempty"`
		}
		if rpcErr := decodeToolArgs(name, args, &req); rpcErr != nil {
			return MCPToolResult{}, rpcErr
		}

		var resp struct {
			SkillID      string `json:"skillId"`
			Instructions string `json:"instructions"`
		}
		err := s.client.Call(ctx, "skills.load_body", s.projectParams(map[string]any{
			"skillId": req.SkillID,
			"version": req.Version,
		}), &resp)
		if err != nil {
			return FormatErrorResult(err), nil
		}
		if resp.Instructions == "" {
			// The daemon answered with no instruction body; report that
			// instead of substituting canned instructions.
			return FormatErrorResult(domain.NewError(
				"LPSM-CORE-INTERNAL",
				fmt.Sprintf("skill %s returned no instructions from the daemon", req.SkillID),
				map[string]any{"skillId": req.SkillID},
			)), nil
		}
		return MCPToolResult{Content: []MCPContent{{Type: "text", Text: resp.Instructions}}}, nil

	case "read_skill_resource":
		var req struct {
			SkillID string `json:"skillId"`
			Path    string `json:"path"`
		}
		if rpcErr := decodeToolArgs(name, args, &req); rpcErr != nil {
			return MCPToolResult{}, rpcErr
		}

		var resp struct {
			Content string `json:"content"`
		}
		err := s.client.Call(ctx, "skills.read_resource", s.projectParams(map[string]any{
			"skillId": req.SkillID,
			"path":    req.Path,
		}), &resp)
		if err != nil {
			return FormatErrorResult(err), nil
		}
		return MCPToolResult{Content: []MCPContent{{Type: "text", Text: resp.Content}}}, nil

	case "invoke_capability":
		var req struct {
			CapabilityID string          `json:"capabilityId"`
			Arguments    json.RawMessage `json:"arguments"`
		}
		if rpcErr := decodeToolArgs(name, args, &req); rpcErr != nil {
			return MCPToolResult{}, rpcErr
		}

		var resp struct {
			Output  string `json:"output"`
			IsError bool   `json:"isError"`
		}
		err := s.client.Call(ctx, "provider.invoke", map[string]any{
			"capabilityId": req.CapabilityID,
			"arguments":    req.Arguments,
		}, &resp)
		if err != nil {
			return FormatErrorResult(err), nil
		}
		return MCPToolResult{
			Content: []MCPContent{{Type: "text", Text: resp.Output}},
			IsError: resp.IsError,
		}, nil

	case "get_invocation":
		var req struct {
			InvocationID string `json:"invocationId"`
		}
		if rpcErr := decodeToolArgs(name, args, &req); rpcErr != nil {
			return MCPToolResult{}, rpcErr
		}

		var resp any
		err := s.client.Call(ctx, "invocation.get", map[string]any{
			"invocationId": req.InvocationID,
		}, &resp)
		if err != nil {
			return FormatErrorResult(err), nil
		}
		outBytes, _ := json.MarshalIndent(resp, "", "  ")
		return MCPToolResult{Content: []MCPContent{{Type: "text", Text: string(outBytes)}}}, nil

	case "cancel_invocation":
		var req struct {
			InvocationID string `json:"invocationId"`
		}
		if rpcErr := decodeToolArgs(name, args, &req); rpcErr != nil {
			return MCPToolResult{}, rpcErr
		}

		// The daemon owns the invocation: the tool renders what the daemon
		// cancelled, including the receipt it wrote. A local "cancelled"
		// claim would be a state this process never observed.
		var resp any
		err := s.client.Call(ctx, "invocation.cancel", map[string]any{
			"invocationId": req.InvocationID,
		}, &resp)
		if err != nil {
			return FormatErrorResult(err), nil
		}
		outBytes, _ := json.MarshalIndent(resp, "", "  ")
		return MCPToolResult{Content: []MCPContent{{Type: "text", Text: string(outBytes)}}}, nil

	default:
		return FormatErrorResult(domain.ErrNotFound("tool", name)), nil
	}
}

// projectParams returns the params for a tool that selects installs by project,
// adding the shim's project root when it has one. An empty root omits the key
// entirely rather than sending "", so the daemon never has to tell "no project
// context" apart from an empty path. The map is freshly built by each caller,
// so mutating it here is safe.
func (s *Shim) projectParams(params map[string]any) map[string]any {
	if s.ProjectRoot == "" {
		return params
	}
	if params == nil {
		params = map[string]any{}
	}
	params["projectRoot"] = s.ProjectRoot
	return params
}

// installedRow is one UNIQUE capability in the installed panel, collapsed from
// several deployments that carry it. The daemon emits one item per host
// registration and one per host detection, so a machine with nine agents
// reported the same external server nine times and the header count read as
// nine capabilities. A row keeps the number of deployments instead, which is
// the fact the duplicates were hiding.
type installedRow struct {
	item        CapabilityItem
	deployments int      // how many reported items collapsed into this row
	hosts       []string // host ids in first-seen order (external detections only)
}

// panelKey is the identity a row groups by: an external detection is one
// capability per kind+name however many agents carry it; a skill is one
// capability per scope+name (the ledger names one row per agent directory);
// everything else is keyed by its install id.
func panelKey(it CapabilityItem) string {
	switch {
	case it.IsExternal:
		return "external\x00" + strings.ToLower(it.Kind) + "\x00" + strings.ToLower(it.Name)
	case it.Kind == "skill":
		return "skill\x00" + strings.ToLower(it.Scope) + "\x00" + strings.ToLower(it.Name)
	default:
		return "managed\x00" + it.ID
	}
}

// externalHostOf recovers the host id from a detected entry's id, which the
// daemon mints as "external:<host>:<name>". An id with any other shape reports
// no host rather than a placeholder.
func externalHostOf(it CapabilityItem) string {
	if !it.IsExternal {
		return ""
	}
	rest, ok := strings.CutPrefix(it.ID, "external:")
	if !ok {
		return ""
	}
	host, _, ok := strings.Cut(rest, ":")
	if !ok || host == "" {
		return ""
	}
	return host
}

// groupInstalledItems collapses duplicate deployments, keeping first-seen
// order and the most useful observed status in each group: a capability that
// is Ready in one agent stays Ready even when another agent's copy is stopped.
func groupInstalledItems(items []CapabilityItem) []installedRow {
	index := make(map[string]int, len(items))
	rows := make([]installedRow, 0, len(items))
	for _, it := range items {
		key := panelKey(it)
		if i, ok := index[key]; ok {
			rows[i].deployments++
			if host := externalHostOf(it); host != "" && !containsString(rows[i].hosts, host) {
				rows[i].hosts = append(rows[i].hosts, host)
			}
			if statusRank(it.Status) > statusRank(rows[i].item.Status) {
				rows[i].item.Status = it.Status
			}
			continue
		}
		index[key] = len(rows)
		row := installedRow{item: it, deployments: 1}
		if host := externalHostOf(it); host != "" {
			row.hosts = append(row.hosts, host)
		}
		rows = append(rows, row)
	}
	return rows
}

func containsString(list []string, want string) bool {
	for _, v := range list {
		if v == want {
			return true
		}
	}
	return false
}

// statusRank orders observed statuses so a group keeps its best one.
func statusRank(s InstalledStatus) int {
	switch s {
	case StatusReady:
		return 3
	case StatusNeedsAuth:
		return 2
	case StatusDisabled:
		return 1
	default:
		return 0
	}
}

// deploymentSummary prints both numbers when they differ: a bare "83" read as
// 83 capabilities, and "11 unique" alone hides why the reader saw more rows.
func deploymentSummary(deployments, unique int) string {
	capabilities := "capabilities"
	if unique == 1 {
		capabilities = "capability"
	}
	if deployments == unique {
		return fmt.Sprintf("%d unique %s", unique, capabilities)
	}
	return fmt.Sprintf("%d deployments · %d unique %s", deployments, unique, capabilities)
}

func agentWord(n int) string {
	if n == 1 {
		return "agent"
	}
	return "agents"
}

// FormatInstalledPanel renders the in-agent 4-tab capability layout for installed tools.
func FormatInstalledPanel(items []CapabilityItem) string {
	rows := groupInstalledItems(items)
	var sb strings.Builder
	sb.WriteString("┌────────────────────────────────────────────────────────────────────────┐\n")
	sb.WriteString("│                          LiteSPM Capabilities                          │\n")
	sb.WriteString("├──────────────┬──────────────┬──────────────┬───────────────────────────┤\n")
	sb.WriteString("│ [MCP SERVERS]│[AGENT SKILLS]│  [PLUGINS]   │")
	// The installed-count header is cut to the column width in runes, not
	// bytes: slicing the byte string at [:27] split the multi-byte `●`
	// (U+25CF) mid-sequence and emitted invalid UTF-8 whenever the count
	// grew the prefix past the cut point.
	headerRunes := []rune(fmt.Sprintf("     [INSTALLED (%d)] ●   ", len(rows)))
	if len(headerRunes) > 27 {
		headerRunes = headerRunes[:27]
	}
	sb.WriteString(string(headerRunes))
	sb.WriteString("│\n")
	sb.WriteString("└──────────────┴──────────────┴──────────────┴───────────────────────────┘\n\n")

	if len(rows) == 0 {
		sb.WriteString("No capabilities currently installed. Use `search_catalog` to discover tools.\n")
		return sb.String()
	}

	sb.WriteString(deploymentSummary(len(items), len(rows)))
	sb.WriteString("\n")
	sb.WriteString("Status: ● Ready | 🟡 Needs Auth | ○ Stopped | — Unknown | [External / Detected] Read-Only\n\n")
	sb.WriteString("| Status | Kind | Name / ID | Notes / Action |\n")
	sb.WriteString("|---|---|---|---|\n")

	for _, row := range rows {
		it := row.item
		var statusDot string
		switch it.Status {
		case StatusReady:
			statusDot = "● Ready"
		case StatusNeedsAuth:
			statusDot = "🟡 Needs Auth"
		case StatusDisabled:
			statusDot = "○ Stopped"
		default:
			// The daemon omits Status when it has no observed health data
			// (tools.list does not health-check installs). Rendering that
			// zero/unknown value as "Stopped" would fabricate a state LiteSPM
			// cannot observe, so it is reported as Unknown instead.
			statusDot = "— Unknown"
		}

		note := "Managed [Uninstall: litespm install remove " + it.ID + "]"
		if it.Kind == "skill" {
			note = "Managed [Uninstall: litespm skills remove " + it.Name + "]"
		}
		if it.IsExternal {
			// The label names the way to take ownership of the entry, and
			// there IS one now: the adopt_capability tool records the
			// ownership without writing a byte to the host's configuration.
			// The count is how many agents' configs carry this one server.
			if len(row.hosts) > 0 {
				note = fmt.Sprintf("[External / Detected] in %d %s (adopt with adopt_capability)", len(row.hosts), agentWord(len(row.hosts)))
			} else {
				note = "[External / Detected] (adopt with adopt_capability)"
			}
		} else if it.Verified && it.Kind != "skill" {
			note = "Verified ✓ [Uninstall: litespm install remove " + it.ID + "]"
		}
		if !it.IsExternal && row.deployments > 1 {
			note += fmt.Sprintf(" · in %d %s", row.deployments, agentWord(row.deployments))
		}

		sb.WriteString(fmt.Sprintf("| %s | %s | **%s** | %s |\n", statusDot, strings.ToUpper(it.Kind), it.Name, note))
	}

	return sb.String()
}

// knownTool reports whether name is one of the 13 canonical tools this shim
// advertises in tools/list.
func (s *Shim) knownTool(name string) bool {
	for _, tool := range s.tools {
		if tool.Name == name {
			return true
		}
	}
	return false
}

// standaloneError is the fail-closed tool result used when the shim has no
// daemon connection. The bridge holds no capability data of its own, so every
// tool reports the missing connection instead of inventing results, statuses,
// or inventory.
func standaloneError(tool string) MCPToolResult {
	err := domain.NewError(
		"LPSM-IPC-DAEMON-UNREACHABLE",
		fmt.Sprintf("tool %s: not connected to daemon (standalone mode); no LiteSPM daemon connection, so no capability data is available", tool),
		map[string]any{"tool": tool, "mode": "standalone"},
	)
	err.Retryable = true
	return FormatErrorResult(err)
}

// FormatErrorResult converts any error into a machine-readable JSON error envelope.
func FormatErrorResult(err error) MCPToolResult {
	if err == nil {
		fallbackErr := domain.ErrInternal("unknown error", nil)
		jsonBytes, _ := fallbackErr.JSON()
		return MCPToolResult{
			Content: []MCPContent{{Type: "text", Text: string(jsonBytes)}},
			IsError: true,
		}
	}
	var lpsmErr *domain.LPSMError
	if errors.As(err, &lpsmErr) {
		jsonBytes, _ := lpsmErr.JSON()
		return MCPToolResult{
			Content: []MCPContent{{Type: "text", Text: string(jsonBytes)}},
			IsError: true,
		}
	}

	fallbackErr := domain.ErrInternal(err.Error(), nil)
	jsonBytes, _ := fallbackErr.JSON()
	return MCPToolResult{
		Content: []MCPContent{{Type: "text", Text: string(jsonBytes)}},
		IsError: true,
	}
}

type readWriter struct {
	r io.Reader
	w io.Writer
}

func (rw *readWriter) Read(p []byte) (n int, err error) {
	return rw.r.Read(p)
}

func (rw *readWriter) Write(p []byte) (n int, err error) {
	return rw.w.Write(p)
}
