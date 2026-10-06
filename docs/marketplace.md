# Marketplace and Agent Library

Agent publication is implemented by the [Agent Store](standards/agent-store.md);
this document remains the broader marketplace proposal.

> **Status:** aspirational target-state design — not implemented in code.

One marketplace. One library. MCP servers, API connectors, skills, workflow templates, and generated plugins all enter through the same marketplace/library flow. The marketplace is where you discover them. The library is where you manage what's installed. Agents consume assignable capabilities from the library, while workflows and plugins are installed, activated, and invoked by the platform.

This document describes the unified experience. The underlying systems are documented separately:
- [skills.md](skills.md) — skill structure, security verification, community catalog
- [external-tool-integration.md](external-tool-integration.md) — MCP servers, credential flow, context loading
- [tool-registry-spec.md](tool-registry-spec.md) — tool registry, grants, execution enforcement

---

## 1. Unified Capability Model

The docs need four layers to stay buildable:

- marketplace category — how an item is presented in browse/search UI
- library item type — what durable thing is installed into the org library
- agent capability kind — what an agent can directly call or load
- runtime object — what the platform executes or activates

From the user's perspective, the marketplace initially presents five top-level categories:

| Marketplace Category | What It Is | Library Item Type | Example |
|---|---|---|---|
| **MCP Server** | A service that exposes tools via the MCP protocol | `mcp_server` | "PostgreSQL", "Stripe", "GitHub" |
| **API Connector** | A grouped set of HTTP endpoint-backed tools | `api_connector` | "Stripe API", "HubSpot API" |
| **Skill** | A packaged behaviour: instructions + tools + plan | `skill` | "Deploy to Staging", "Generate Minutes" |
| **Workflow Template** | An orchestration blueprint: triggers + steps + bindings | `workflow` | "Sales Call Follow-Up", "Sprint Standup Pipeline" |
| **Generated Plugin** | Reviewed custom code produced from a platform template | `generated_plugin` | "Acme ERP CLI Wrapper" |

Agent-facing capability kinds are narrower:

- MCP servers and API connectors expose tools
- skills expose reusable runbooks
- workflows are installed/activated runtime blueprints and are invoked via explicit workflow actions, not assigned to agents like a normal tool bundle
- generated plugins may expose tools, UI surfaces, or both, depending on their manifest

**API Connectors** are not a separate system — they are a UI category in the marketplace. Under the hood, an API connector is a **library item that groups related tools together** with a credential binding. When you add a "Stripe API" connector, its 24 endpoints become 24 tools in the tool registry — same as MCP server tools. The execution engine handles the HTTP calls directly (no LLM overhead for the request itself). The agent just calls `stripe_create_customer` with arguments, same as any other tool. See [external-tool-integration.md § 3](external-tool-integration.md) for how the endpoint-to-tool mapping and credential injection work.

---

## 2. The Marketplace

The marketplace is a single page with tabs. Every tab has the same layout: browse, search, filter, and install.

### Marketplace Tabs

```
┌──────────────────────────────────────────────────────────────┐
│  MARKETPLACE                                                  │
│                                                                │
│  [ All ]  [ MCP Servers ]  [ API Connectors ]  [ Skills ]  [ Workflows ]  [ Plugins ] │
│                                                                │
│  Search: [_________________________________] [Filter ▾] [Sort ▾]│
│                                                                │
│  Categories: databases | devtools | crm | communication |      │
│              analytics | deployment | documentation | sales |  │
│              support | custom                                  │
│                                                                │
│  ┌──────────────────┐  ┌──────────────────┐  ┌──────────────┐ │
│  │ ⬡ PostgreSQL     │  │ ◆ Deploy to     │  │ ⬢ Stripe API │ │
│  │   MCP Server     │  │   Staging        │  │   Connector  │ │
│  │                  │  │   Skill          │  │              │ │
│  │ 12 tools         │  │ Tools: Bash,     │  │ 24 endpoints │ │
│  │ ★ 4.8 (142)     │  │        WebFetch  │  │ ★ 4.6 (89)  │ │
│  │ ✓ Verified      │  │ ★ 4.9 (247)     │  │ ✓ Verified   │ │
│  │                  │  │ ✓ Verified      │  │              │ │
│  │ [+ Add to       │  │                  │  │ [+ Add to    │ │
│  │    Library]      │  │ [+ Add to       │  │    Library]  │ │
│  └──────────────────┘  │    Library]      │  └──────────────┘ │
│                        └──────────────────┘                    │
│                                                                │
│  ┌──────────────────┐  ┌──────────────────┐  ┌──────────────┐ │
│  │ ⬡ GitHub         │  │ ◆ Review PR     │  │ ⬢ HubSpot   │ │
│  │   MCP Server     │  │   Skill          │  │   Connector  │ │
│  │ ...              │  │ ...              │  │ ...          │ │
│  └──────────────────┘  └──────────────────┘  └──────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### Card Anatomy (Consistent Across Types)

Every capability card shows the same structure regardless of type:

```
┌────────────────────────────────────┐
│ [icon] Name                        │
│ Type badge: MCP Server | API Connector | Skill | Workflow | Plugin
│                                    │
│ One-line description               │
│                                    │
│ Metadata:                          │
│   MCP Server → "12 tools"          │
│   Skill → "Tools: Bash, WebFetch"  │
│   API Connector → "24 endpoints"   │
│   Workflow → "3 steps, 2 agents"   │
│   Plugin → "CLI wrapper" or "UI widget" │
│                                    │
│ Rating: ★ 4.8 (142 reviews)       │
│ Security: ✓ Verified | ⚠ Review Required | ✕ Blocked
│ Source: Platform | Community | Org  │
│                                    │
│ [+ Add to Library]                 │
└────────────────────────────────────┘
```

### Detail Page (Consistent Layout)

Clicking any card opens the detail page with the same structure:

```
┌──────────────────────────────────────────────────────────────┐
│ [icon] PostgreSQL MCP Server              [+ Add to Library] │
│ ★ 4.8 (142 reviews)  |  Platform  |  ✓ Verified             │
│                                                               │
│ TABS: [ Overview ] [ Tools/Endpoints ] [ Security ] [ Reviews ]│
│                                                               │
│ Overview:                                                     │
│   Full description, author, version, changelog                │
│   Required configuration (what you need to provide)           │
│   Dependencies (other capabilities needed)                    │
│                                                               │
│ Tools/Endpoints:                                              │
│   MCP Server → list of tools it exposes                       │
│   Skill → step-by-step plan preview                           │
│   API Connector → list of endpoints with methods              │
│   Plugin → manifest summary, runtime policy, exposed tools/UI │
│                                                               │
│ Security:                                                     │
│   Security scan results                                       │
│   Risk rating                                                 │
│   Findings (if any)                                           │
│                                                               │
│ Reviews:                                                      │
│   User ratings and written reviews                            │
└──────────────────────────────────────────────────────────────┘
```

### "All" Tab — Unified Search

The "All" tab searches across all categories simultaneously. Results are ranked by relevance regardless of type. A search for "create contact" might return:

1. **Acme CRM API** (connector) — has `acme_create_contact` endpoint
2. **Sales Workflow** (workflow) — creates contacts as part of a larger flow
3. **HubSpot** (MCP server) — has contact creation tools

This is the most useful view for agents and users who know what they want to accomplish but don't know which category provides it.

---

## 3. The Library

The library is what the organization has installed. Marketplace items become library items when you click "Add to Library."

Important distinction:

- MCP servers, API connectors, skills, and some generated plugins can be assigned to agents or roles
- workflow templates are installed as workflow installations and activated by the platform
- agents interact with workflows through explicit workflow actions/tools, not ordinary capability assignment rows

### Library Page

```
┌──────────────────────────────────────────────────────────────┐
│  MY LIBRARY                                                   │
│                                                                │
│  [ All ]  [ MCP Servers ]  [ API Connectors ]  [ Skills ]  [ Workflows ]  [ Plugins ] │
│                                                                │
│  Search: [_________________________________] [Filter ▾]        │
│                                                                │
│  Scope: [ Organization ▾ ]                                     │
│         (or: specific project, team, channel, user)            │
│                                                                │
│  ┌──────────────────────────────────────────────────────────┐ │
│  │ ⬡ PostgreSQL          Active    Org-wide    12/12 tools  │ │
│  │   Last used: 2h ago   ★ 4.8    Assigned to: 3 agents    │ │
│  │   [ Configure ] [ Manage Tools ] [ Assign to Agent ]      │ │
│  ├──────────────────────────────────────────────────────────┤ │
│  │ ◆ Deploy to Staging   Active    #engineering  v3         │ │
│  │   Last used: 1d ago   ★ 4.9    Assigned to: 2 agents    │ │
│  │   [ Edit ] [ View Runs ] [ Activate ]                     │ │
│  ├──────────────────────────────────────────────────────────┤ │
│  │ ⬢ Acme CRM API        Active    Sales team   24 endpts  │ │
│  │   Last used: 30m ago  ★ 4.6    Assigned to: 1 agent     │ │
│  │   [ Configure ] [ Manage Endpoints ] [ Assign to Agent ]  │ │
│  ├──────────────────────────────────────────────────────────┤ │
│  │ ◆ Generate Minutes     Active    Org-wide    v2          │ │
│  │   Last used: 3h ago   ★ 4.7    Assigned to: 5 agents    │ │
│  │   [ View Runs ] [ Activate ]                              │ │
│  └──────────────────────────────────────────────────────────┘ │
│                                                                │
│  [+ Browse Marketplace]  [+ Create Custom Connector]           │
│  [+ Create Skill]                                              │
└──────────────────────────────────────────────────────────────┘
```

### Library Item States

Every library item has a consistent state model:

```
                    ┌──────────┐
                    │ Pending  │  ← just added, needs setup/approval
                    │ Setup    │
                    └────┬─────┘
                         │ configured + approved
                         ▼
    ┌───────┐      ┌──────────┐      ┌──────────┐
    │ Error │ ◄──► │  Active   │ ──── │  Paused  │
    └───────┘      └──────────┘      └──────────┘
                         │
                         ▼
                   ┌──────────┐
                   │ Removed  │
                   └──────────┘
```

- **Pending Setup**: Added from marketplace, needs configuration (credentials, scope, approval)
- **Active**: Working, available to assigned agents
- **Paused**: Temporarily disabled by admin (agents can't use it but it's not deleted)
- **Error**: Health check failing or credential expired
- **Removed**: Uninstalled from library (agents lose access, audit trail preserved)

### Adding to Library Flow

```
User clicks [+ Add to Library] on a marketplace item
  │
  ├── MCP Server:
  │     1. Configuration modal: enter credentials, select scope
  │     2. System connects, discovers tools
  │     3. Admin reviews/approves discovered tools
  │     4. Active in library → assignable to agents
  │
  ├── Skill:
  │     1. If Platform skill: immediately active (pre-verified)
  │     2. If Community skill: enters as draft → security scan → review → active
  │     3. If Org skill (from another scope): grant created → active
  │     4. Active in library → assignable to agents
  │
  └── API Connector:
        1. Configuration modal: enter base URL, credentials, select scope
        2. If OpenAPI spec found: auto-import endpoints
        3. If not: manual endpoint definition
        4. Admin reviews endpoints, sets risk levels
        5. Active in library → assignable to agents
```

---

## 4. Agent Editor Integration

The agent editor is where you configure what capabilities an agent has. The library feeds directly into this.

### Agent Capabilities Tab

```
┌──────────────────────────────────────────────────────────────┐
│  AGENT: Sales Assistant                                       │
│                                                                │
│  [ General ] [ Capabilities ] [ Memory ] [ Policies ]          │
│                                                                │
│  CAPABILITIES                                                  │
│                                                                │
│  ┌─ Assigned from Library ──────────────────────────────────┐ │
│  │                                                          │ │
│  │  ⬡ HubSpot MCP Server                        [Remove]   │ │
│  │    Tools enabled: 8/15  [Manage ▾]                       │ │
│  │                                                          │ │
│  │  ◆ Extract Action Items                       [Remove]   │ │
│  │    v2, org-wide                                          │ │
│  │                                                          │ │
│  │  ◆ Generate Meeting Minutes                   [Remove]   │ │
│  │    v3, org-wide                                          │ │
│  │                                                          │ │
│  │  ⬢ Acme CRM API                              [Remove]   │ │
│  │    Endpoints enabled: 12/24  [Manage ▾]                  │ │
│  │                                                          │ │
│  └──────────────────────────────────────────────────────────┘ │
│                                                                │
│  ┌─ Inherited from Role: "sales-agent" ─────────────────────┐ │
│  │                                                          │ │
│  │  ◆ Summarize Email Thread          (from role, read-only)│ │
│  │  ⬡ Slack MCP Server                (from role, read-only)│ │
│  │                                                          │ │
│  └──────────────────────────────────────────────────────────┘ │
│                                                                │
│  ┌─ Available from Scope (channel/team/project) ────────────┐ │
│  │                                                          │ │
│  │  ◆ Sales Playbook             #sales-team    [+ Assign]  │ │
│  │  ⬢ Salesforce API             sales-project  [+ Assign]  │ │
│  │                                                          │ │
│  └──────────────────────────────────────────────────────────┘ │
│                                                                │
│  [+ Add from Library]  [+ Browse Marketplace]                  │
└──────────────────────────────────────────────────────────────┘
```

### Capability Assignment

Three sources for an agent's capabilities:

1. **Direct assignment**: Admin explicitly assigns a library item to this agent
2. **Role inheritance**: Agent's role includes certain capabilities (read-only in agent editor, managed at role level)
3. **Scope availability**: Capabilities shared to the agent's channel/team/project are available but not auto-assigned — admin opts in per agent

### Per-Agent Capability Configuration

When assigning a capability to an agent, the admin can configure:

**For MCP Servers:**
- Which tools from the server are enabled (checkbox per tool)
- Per-tool config overrides (timeouts, rate limits)
- Credential override (use agent-specific or personal credentials instead of org default)

**For Skills:**
- Input parameter defaults (pre-fill common values)
- Execution constraints (max duration, approval required)
- Auto-execute triggers (run this skill automatically on certain events)

**For API Connectors:**
- Which endpoints are enabled (checkbox per endpoint)
- Per-endpoint config overrides
- Credential override

---

## 5. Unified Data Model

Under the hood, all three capability types register into the same tool registry. The library is a view over this.

### Library Item Table

```
library_items
  id               UUID PK
  organization_id  UUID FK → organizations
  
  -- What this is
  item_type        TEXT — "mcp_server" | "api_connector" | "skill" | "workflow" | "generated_plugin"
  item_id          UUID — FK to mcp_server_instances, api_connectors, skills, workflow_templates, or generated_plugins
  -- NOTE: MCP servers and API connectors both produce tools in the tool registry.
  -- API connectors are backed by endpoint-to-tool mappings (see external-tool-integration.md § 3),
  -- not a separate connector system. They exist as a marketplace category for discoverability.
  
  -- Marketplace source
  catalog_ref      TEXT — marketplace catalog ID (null if org-created)
  
  -- Scoping
  scope_type       TEXT — home scope: "system" | "organization" | "project" | "team" | "channel" | "user"
  scope_id         TEXT
  
  -- State
  status           ENUM (pending_setup, active, paused, error, removed)
  error_message    TEXT
  
  -- Display
  name             TEXT
  description      TEXT
  icon_url         TEXT
  category         TEXT
  tags             TEXT[]
  
  -- Stats
  assigned_agent_count INT DEFAULT 0
  last_used_at     TIMESTAMPTZ
  
  -- Metadata
  installed_by     UUID FK → users
  created_at       TIMESTAMPTZ
  updated_at       TIMESTAMPTZ
  
  @@unique([organization_id, item_type, item_id])
  @@index([organization_id, status])
  @@index([organization_id, scope_type, scope_id])
```

Additional multi-scope visibility for library items is represented through the shared `resource_scope_bindings` table described in the agent implementation plan. `scope_type/scope_id` on `library_items` is the home scope, not the entire visibility model.

### Unified Assignment Table

```
capability_assignments
  id               UUID PK
  library_item_id  UUID FK → library_items
  
  -- Target
  target_type      TEXT — "agent" | "role"
  target_id        UUID
  
  -- Config
  enabled_tools    TEXT[] — which tools/endpoints are enabled (null = all)
  config_overrides JSONB — per-assignment configuration
  credential_ref   TEXT — override credential (null = use library item default)
  
  -- State
  enabled          BOOLEAN DEFAULT true
  
  assigned_by      UUID FK → users
  created_at       TIMESTAMPTZ
  updated_at       TIMESTAMPTZ
  
  @@unique([library_item_id, target_type, target_id])
```

`capability_assignments` is the canonical assignment model. Any type-specific tables such as `skill_assignments` are extension records for extra config, not a second assignment source of truth.

`workflow` library items are the main exception: they are installed into `workflow_installations` and activated by the platform instead of being attached through `capability_assignments`.

### How It Connects

```
Marketplace catalog
  │
  ├── User clicks "Add to Library"
  │   → Creates: library_items row (status: pending_setup)
  │   → Creates: underlying record (mcp_server_instances, api_connectors, skills, workflow_templates, or generated_plugins)
  │
  ├── Admin configures + approves
  │   → library_items status: active
  │   → Tools registered in ToolRegistryEntry
  │
  ├── Admin assigns to agent (MCP/API/skill/assignable plugin only)
  │   → Creates: capability_assignments row
  │   → Creates: ToolGrant rows for each enabled tool
  │
  ├── Admin installs/activates workflow
  │   → Creates: workflow_installations row
  │   → Materializes workflow_triggers
  │
  └── Agent uses capability
      → Agent discovers via Tier 1 directory
      → Loads via load_tools / load_skill
      → Executes
      → Outcome → procedural memory
```

---

## 6. Marketplace API

### Browsing

```
GET /api/marketplace
  ?type=mcp_server|api_connector|skill|workflow|generated_plugin — filter by type
  &category=devtools                        — filter by category
  &q=search+terms                           — full-text + semantic search
  &source=platform|community|org            — filter by source
  &sort=popular|rating|newest|most_used     — sort order
  &limit=25&cursor=...                      — pagination

Response: {
  items: [
    {
      id: "uuid",
      type: "mcp_server",
      name: "PostgreSQL",
      description: "...",
      category: "databases",
      source: "platform",
      rating: 4.8,
      review_count: 142,
      security_status: "verified",
      metadata: {
        tool_count: 12,         // MCP server
        // or: required_tools: [...],  // skill
        // or: endpoint_count: 24,     // API connector
      }
    },
    ...
  ],
  pagination: { cursor: "...", total: 47 }
}
```

### Library Management

```
POST   /api/library                         — add marketplace item to library
GET    /api/library                         — list library items
GET    /api/library/{id}                    — get library item detail
PATCH  /api/library/{id}                    — update config/status
DELETE /api/library/{id}                    — remove from library (soft delete)

POST   /api/library/{id}/assign             — assign to agent/role
DELETE /api/library/{id}/assign/{aid}        — remove assignment
GET    /api/library/{id}/assignments         — list assignments

Note: `workflow` items are installed/activated through workflow installation endpoints, not `/assign`.

GET    /api/agents/{id}/capabilities         — all capabilities for an agent (unified view)
```

---

## 7. Design Principles

### 1. One marketplace, consistent UX
Users don't care about the technical distinction between MCP servers, API connectors, skills, and workflows. They care about what they can do. The marketplace presents all capabilities uniformly. MCP servers and API connectors are both "apps that provide tools" — the difference is just how they connect (standardized protocol vs HTTP endpoint definitions). Both produce tools in the same registry.

### 2. Library is the gate
Nothing reaches an agent without going through the library. The library is where scoping, configuration, approval, and credential management happen. The marketplace is just discovery.

### 3. Agent editor is assignment
The agent editor doesn't install or configure capabilities — it assigns library items to agents and optionally narrows which tools/endpoints are enabled. Configuration lives at the library level.

### 4. Security is consistent
Every capability type goes through the same security pipeline. MCP servers have their tools scanned. Skills go through the 4-stage verification. API connectors have their endpoints risk-classified. The security tab on the detail page shows the same structure regardless of type.

### 5. Scope flows down, assignment is explicit
Library items are scoped (system/organization/project/team/channel/user). An agent in scope can see available capabilities. But seeing is not having — capabilities must be explicitly assigned to an agent before the agent can use them. Scope makes them available; assignment makes them active.

---

## 8. Workflow Templates

Workflow templates are the highest-level capability in the marketplace. While MCP servers, skills, and API connectors give agents individual capabilities, workflow templates wire everything together into end-to-end automated pipelines.

### What a Workflow Template Is

A workflow template is a blueprint that combines:
- **Trigger(s)** — what event starts the workflow
- **Steps** — an ordered sequence of agent tasks, each using skills and/or tools
- **Routing** — which agent handles each step (or "best available")
- **Connectors** — which MCP servers / API connectors the workflow requires
- **Variables** — typed workflow inputs and resource selectors resolved at install time or run time
- **Execution environments** — optional VM/container/team templates for coding, triage, test, and deploy steps
- **Output actions** — what happens when the workflow completes

### Workflow Template Schema

```
workflow_templates
  id               UUID PK
  organization_id  UUID FK → organizations
  
  name             TEXT
  description      TEXT
  version          INT
  status           ENUM (draft, testing, active, paused, deprecated, archived)
  
  -- The blueprint
  triggers         JSONB — array of trigger definitions (event type + conditions)
  steps            JSONB — ordered execution steps (see below)
  
  -- Dependencies
  required_skills  TEXT[] — skills this workflow uses
  required_tools   TEXT[] — tools needed (from MCP servers or connectors)
  required_connectors TEXT[] — connectors by slug
  required_environment_templates TEXT[] — environment templates by slug
  
  -- Typed variables / bindings
  variable_schema  JSONB — typed workflow variables and selectors
  binding_schema   JSONB — constrained bindings to installed capabilities/resources

  -- Configuration
  default_config   JSONB — default parameters for the workflow
  config_schema    JSONB — JSON Schema for configurable parameters
  
  -- Security
  security_scan_id UUID FK → skill_security_scans (same scan pipeline as skills)
  risk_level       TEXT — "low" | "medium" | "high"
  
  -- Metadata
  category         TEXT
  tags             TEXT[]
  author_id        UUID FK → users
  source           TEXT — "platform" | "community" | "org"
  
  -- Stats
  run_count        INT DEFAULT 0
  success_rate     FLOAT
  avg_duration_s   FLOAT
  last_run_at      TIMESTAMPTZ
  
  created_at       TIMESTAMPTZ
  updated_at       TIMESTAMPTZ
  
  @@unique([organization_id, name])
```

### Step Definition

Each step in a workflow defines what happens:

```typescript
type WorkflowStep = {
  id: string                     // unique step identifier
  name: string                   // "Extract action items"
  order: number                  // execution order (steps with same order run in parallel)
  
  // What to execute
  type: "skill" | "agent_task" | "action" | "condition" | "wait"
  
  // For type: "skill"
  skill_name?: string            // which skill to run
  skill_input?: Record<string, unknown>  // parameters (can reference prior step outputs)
  
  // For type: "agent_task"
  agent_id?: string              // specific agent, or null for intelligent routing
  agent_role?: string            // route to any agent with this role
  task_description?: string      // what the agent should do
  
  // For type: "action"
  action_type?: string           // "send_email" | "create_task" | "update_crm" | "post_message"
  action_config?: Record<string, unknown>
  
  // For type: "condition"
  condition?: {                  // branch based on prior step output
    field: string                // e.g., "steps.extract_items.output.action_count"
    operator: "eq" | "gt" | "lt" | "contains" | "exists"
    value: unknown
    then_step: string            // step ID to jump to if true
    else_step?: string           // step ID if false (or skip to next)
  }
  
  // For type: "wait"
  wait_config?: {
    duration_minutes?: number    // wait N minutes
    until_event?: string         // wait for specific event type
    timeout_minutes?: number     // max wait time before failing
  }
  
  // Error handling
  on_failure: "stop" | "skip" | "retry" | "fallback"
  retry_count?: number
  fallback_step?: string         // step ID to run on failure
  
  // Output
  output_key?: string            // key name for this step's output (referenced by later steps)
}
```

### Typed Variables and Secure Resource Selection

Workflow configuration must not rely on arbitrary free-text identifiers for sensitive resources. A workflow needs typed variables that resolve only to resources already visible to the installing user and already allowed by scope/policy.

Use two layers:

- `variable_schema`: typed values used by the workflow at runtime
- `binding_schema`: constrained selectors that bind a workflow to installed connectors, repos, boards, mailboxes, environment templates, channels, and secret refs

Example variable kinds:

- `string`, `number`, `boolean`
- `enum`
- `json`
- `secret_ref`
- `connector_ref`
- `connector_resource_ref`
- `environment_template_ref`
- `agent_ref`
- `channel_ref`
- `repo_ref`

Example binding rule:

- A `repo_ref` for GitHub is not entered as free text
- The install UI queries the assigned GitHub connector under the current actor context
- The user can only pick repositories the connector can already see and the current policy allows
- The saved binding stores provider metadata such as `{ connector_slug, external_id, display_name }`, not arbitrary text

This is how workflows stay universal while still secure:

- the template declares what kind of thing it needs
- the install flow resolves candidates from assigned capabilities
- the user selects from an allowlisted set
- runtime uses the saved binding, not fresh free-text input

Example schema:

```json
{
  "variable_schema": {
    "type": "object",
    "properties": {
      "target_repo": {
        "type": "repo_ref",
        "provider": "github",
        "source": "connector_binding",
        "description": "Repository the workflow may act on"
      },
      "issue_label_to_start_fix": {
        "type": "string",
        "default": "do-pr"
      },
      "customer_contact": {
        "type": "connector_resource_ref",
        "provider": "crm",
        "resource_type": "contact"
      },
      "coding_environment": {
        "type": "environment_template_ref",
        "capabilities": ["shell", "git", "node", "codex"]
      }
    },
    "required": ["target_repo", "coding_environment"]
  }
}
```

### Execution Environment Bindings

Workflow steps may request interactive or non-interactive execution environments.

Phase 8 intentionally supports only:

- `docker` container
- `gcloud` VM or function/job

`localhost`, `aws`, and other providers can be added later through the same provider interface, but they are not part of the initial template contract.

The workflow never hardcodes provider credentials or raw machine IDs. It binds to an allowed environment template and launches an instance through the platform.

Environment bindings should support:

- template selection from visible environment templates
- provider-neutral capability requirements
- secret ref attachments as explicit bindings
- terminal/SSH observability where enabled
- ephemeral lease + teardown policy

Secret injection must use secret refs, not plaintext:

- workflow stores `secret_ref` bindings
- launch resolves them at attach time
- secrets may be mounted as env vars, files, SSH keys, or cloud credentials
- audit logs record the binding and mount target, never the secret value

### Execution Environment Templates, Instances, and Usage

Execution environments are directly billable infrastructure. The platform must track what was launched, by whom, for what run/workflow/plugin, and how long it ran.

Use three layers:

- `execution_environment_templates` — reusable definitions users may bind to workflows/plugins
- `execution_environment_instances` — actual launched environments
- `execution_usage_ledger` — normalized cost and usage records

Example schema:

```
execution_environment_templates
  id               UUID PK
  organization_id  UUID FK → organizations
  name             TEXT
  slug             TEXT
  provider         TEXT — "docker" | "gcloud"
  mode             TEXT — "container" | "vm" | "function"
  home_scope_type  TEXT
  home_scope_id    TEXT
  image_ref        TEXT
  capability_tags  TEXT[]
  pricing_model    JSONB
  created_by       UUID FK → users
  created_at       TIMESTAMPTZ
  updated_at       TIMESTAMPTZ

execution_runners
  id               UUID PK
  organization_id  UUID FK → organizations
  name             TEXT
  status           TEXT — online/offline/draining
  provider         TEXT — "docker" | "gcloud"
  capability_tags  TEXT[]
  supported_modes  TEXT[] — container/vm/function
  heartbeat_at     TIMESTAMPTZ
  metadata_json    JSONB
  created_at       TIMESTAMPTZ
  updated_at       TIMESTAMPTZ

execution_leases
  id               UUID PK
  runner_id        UUID FK → execution_runners
  instance_id      UUID FK → execution_environment_instances
  artifact_ref     TEXT
  policy_bundle    JSONB
  secret_binding_ids UUID[]
  lease_token_hash TEXT
  leased_at        TIMESTAMPTZ
  expires_at       TIMESTAMPTZ
  completed_at     TIMESTAMPTZ
  revoked_at       TIMESTAMPTZ

execution_environment_instances
  id               UUID PK
  template_id      UUID FK → execution_environment_templates
  runner_id        UUID FK → execution_runners
  status           TEXT — launching/ready/running/stopping/terminated/failed
  provider_instance_ref TEXT
  launched_by_actor_type TEXT — "user" | "agent" | "system"
  launched_by_actor_id TEXT
  user_id          UUID FK → users
  agent_id         UUID FK → agents
  workflow_id      UUID FK → workflow_templates
  run_id           UUID FK → runs
  plugin_version_id UUID FK → generated_plugin_versions
  started_at       TIMESTAMPTZ
  ready_at         TIMESTAMPTZ
  stopped_at       TIMESTAMPTZ
  terminated_at    TIMESTAMPTZ
  last_heartbeat_at TIMESTAMPTZ
  teardown_reason  TEXT
  created_at       TIMESTAMPTZ

execution_usage_ledger
  id               UUID PK
  instance_id      UUID FK → execution_environment_instances
  template_id      UUID FK → execution_environment_templates
  provider         TEXT
  meter_type       TEXT — "uptime_min" | "cpu_sec" | "memory_gb_hr" | "storage_gb_hr" | "network_egress_gb" | "invocation"
  quantity         DOUBLE PRECISION
  unit_price       DOUBLE PRECISION
  cost_amount      DOUBLE PRECISION
  currency         TEXT
  actor_type       TEXT
  actor_id         TEXT
  organization_id  UUID FK → organizations
  project_id       UUID
  team_id          UUID
  channel_id       UUID
  user_id          UUID FK → users
  agent_id         UUID FK → agents
  workflow_id      UUID FK → workflow_templates
  run_id           UUID FK → runs
  recorded_at      TIMESTAMPTZ
```

Rules:

- every environment launch creates an instance row
- environment templates resolve to runner capabilities, not raw instance IDs
- scheduler/control plane chooses an eligible runner, issues a short-lived execution lease, and the runner fetches artifacts plus policy from central storage
- runners heartbeat and can be drained without changing workflow/plugin definitions
- every termination writes final billable duration and teardown reason
- usage ledger stores both raw meter quantity and normalized cost
- provider-specific billing details belong in `pricing_model`, not scattered across workflow/plugin records
- broad usage rollups should be sliceable by organization, project, team, channel, user, agent, workflow, and plugin version

This should align with the existing token ledger mindset: environments are billable execution, not incidental logs.

### Workflow Installations

`workflow_templates` are blueprints. Actual activation state, resolved bindings, chosen scope, and trigger materialization belong to a durable installation record.

```
workflow_installations
  id               UUID PK
  workflow_template_id UUID FK → workflow_templates
  organization_id  UUID FK → organizations
  home_scope_type  TEXT — "system" | "organization" | "project" | "team" | "channel" | "user"
  home_scope_id    TEXT
  status           TEXT — draft/testing/active/paused/archived
  config_json      JSONB
  resolved_bindings JSONB
  installed_by     UUID FK → users
  activated_at     TIMESTAMPTZ
  paused_at        TIMESTAMPTZ
  created_at       TIMESTAMPTZ
  updated_at       TIMESTAMPTZ
```

`workflow_triggers` are materialized runtime records derived from an installation, not authored directly on the template.

### Example: Sales Call Follow-Up Workflow

```json
{
  "name": "Sales Call Follow-Up",
  "description": "After a sales call completes, extract action items, update CRM, send follow-up email, and schedule next meeting",
  
  "triggers": [
    {
      "event_type": "conversation.completed",
      "source_filter": ["twilio", "zoom"],
      "conditions": {
        "conversation_type": ["call", "meeting"],
        "has_external_participants": true
      }
    }
  ],
  
  "steps": [
    {
      "id": "generate_minutes",
      "name": "Generate meeting minutes",
      "order": 1,
      "type": "skill",
      "skill_name": "generate-minutes",
      "skill_input": { "transcript": "{{trigger.conversation}}" },
      "on_failure": "stop",
      "output_key": "minutes"
    },
    {
      "id": "extract_items",
      "name": "Extract action items",
      "order": 1,
      "type": "skill",
      "skill_name": "extract-action-items",
      "skill_input": { "transcript": "{{trigger.conversation}}" },
      "on_failure": "skip",
      "output_key": "action_items"
    },
    {
      "id": "check_items",
      "name": "Check if there are action items",
      "order": 2,
      "type": "condition",
      "condition": {
        "field": "steps.extract_items.output.count",
        "operator": "gt",
        "value": 0,
        "then_step": "update_crm",
        "else_step": "send_minutes"
      }
    },
    {
      "id": "update_crm",
      "name": "Update CRM with call notes and action items",
      "order": 3,
      "type": "agent_task",
      "agent_role": "sales-assistant",
      "task_description": "Update the CRM deal record with call notes and action items: {{steps.minutes.output}} / {{steps.action_items.output}}",
      "on_failure": "skip",
      "output_key": "crm_update"
    },
    {
      "id": "schedule_followup",
      "name": "Schedule follow-up meeting",
      "order": 3,
      "type": "action",
      "action_type": "create_calendar_event",
      "action_config": {
        "title": "Follow-up: {{trigger.conversation.title}}",
        "attendees": "{{trigger.conversation.participants}}",
        "when": "next_available_slot",
        "duration_minutes": 30
      },
      "on_failure": "skip"
    },
    {
      "id": "send_minutes",
      "name": "Email minutes to participants",
      "order": 4,
      "type": "action",
      "action_type": "send_email",
      "action_config": {
        "to": "{{trigger.conversation.participants[role=internal].email}}",
        "subject": "Minutes: {{trigger.conversation.title}}",
        "body": "{{steps.minutes.output.formatted}}"
      },
      "on_failure": "retry",
      "retry_count": 2
    }
  ],
  
  "required_skills": ["generate-minutes", "extract-action-items"],
  "required_connectors": ["crm", "email", "calendar"],
  "category": "sales",
  "tags": ["sales", "follow-up", "crm", "meetings"]
}
```

### Example: Sprint Standup Pipeline

```json
{
  "name": "Sprint Standup Pipeline",
  "description": "After standup meeting, generate notes, create tasks for blockers, and post summary to team channel",
  
  "triggers": [
    {
      "event_type": "conversation.completed",
      "conditions": {
        "conversation_type": ["meeting"],
        "metadata.title_contains": ["standup", "daily sync", "daily scrum"]
      }
    }
  ],
  
  "steps": [
    {
      "id": "summarize",
      "name": "Generate standup summary",
      "order": 1,
      "type": "agent_task",
      "agent_role": "meeting-assistant",
      "task_description": "Summarize this standup. For each participant: what they did yesterday, what they're doing today, any blockers.",
      "output_key": "summary"
    },
    {
      "id": "extract_blockers",
      "name": "Extract blockers as tasks",
      "order": 2,
      "type": "skill",
      "skill_name": "extract-action-items",
      "skill_input": { "transcript": "{{trigger.conversation}}", "filter": "blockers" },
      "on_failure": "skip",
      "output_key": "blockers"
    },
    {
      "id": "create_tickets",
      "name": "Create Jira tickets for blockers",
      "order": 3,
      "type": "action",
      "action_type": "create_task",
      "action_config": {
        "system": "jira",
        "project": "{{config.jira_project}}",
        "items": "{{steps.blockers.output}}"
      },
      "on_failure": "skip"
    },
    {
      "id": "post_summary",
      "name": "Post summary to team channel",
      "order": 4,
      "type": "action",
      "action_type": "post_message",
      "action_config": {
        "channel": "{{config.team_channel}}",
        "message": "{{steps.summary.output.formatted}}"
      },
      "on_failure": "retry",
      "retry_count": 1
    }
  ],
  
  "required_skills": ["extract-action-items"],
  "required_connectors": ["jira", "slack"],
  "config_schema": {
    "type": "object",
    "properties": {
      "jira_project": { "type": "string", "description": "Jira project key for blocker tickets" },
      "team_channel": { "type": "string", "description": "Slack channel for standup summaries" }
    },
    "required": ["jira_project", "team_channel"]
  }
}
```

### Example: GitHub Issue Triage → Fix → Customer Follow-Up

This is the canonical software-delivery workflow template:

1. GitHub issue webhook arrives
2. Triage agent classifies the issue and attempts repro in a disposable environment
3. Agent comments back with findings and labels the issue
4. User applies `do-pr`
5. Fix agent launches a coding environment, implements the fix, and opens a PR
6. PR merge event fires
7. Customer-facing agent sends a tailored notification through email/CRM/helpdesk

Example shape:

```json
{
  "name": "Issue Triage to PR to Customer Follow-Up",
  "required_connectors": ["github", "email", "crm"],
  "required_environment_templates": ["coding-vm"],
  "variable_schema": {
    "type": "object",
    "properties": {
      "target_repo": {
        "type": "repo_ref",
        "provider": "github",
        "source": "connector_binding"
      },
      "triage_label_bug": { "type": "string", "default": "bug" },
      "triage_label_needs_info": { "type": "string", "default": "needs-info" },
      "fix_label": { "type": "string", "default": "do-pr" },
      "coding_environment": {
        "type": "environment_template_ref",
        "capabilities": ["shell", "git", "codex", "claude"]
      },
      "notify_channel": {
        "type": "channel_ref"
      }
    },
    "required": ["target_repo", "coding_environment"]
  },
  "triggers": [
    {
      "event_type": "github.issue.opened"
    },
    {
      "event_type": "github.issue.labeled",
      "conditions": {
        "label": "{{config.fix_label}}"
      }
    },
    {
      "event_type": "github.pull_request.merged"
    }
  ],
  "steps": [
    {
      "id": "triage_issue",
      "type": "agent_task",
      "agent_role": "issue-triage",
      "task_description": "Assess the issue, decide whether it is a real bug, and decide whether repro is required.",
      "output_key": "triage"
    },
    {
      "id": "launch_triage_env",
      "type": "action",
      "action_type": "launch_environment",
      "action_config": {
        "template": "{{config.coding_environment}}",
        "mode": "ephemeral",
        "attach_secrets": [
          "binding:github_repo_installation_token",
          "binding:package_registry_read_token"
        ]
      },
      "output_key": "triage_env"
    },
    {
      "id": "attempt_repro",
      "type": "agent_task",
      "agent_role": "issue-triage",
      "task_description": "Use the launched environment to reproduce the issue and capture exact findings.",
      "output_key": "repro"
    },
    {
      "id": "comment_and_label",
      "type": "action",
      "action_type": "github_issue_update",
      "action_config": {
        "repo": "{{config.target_repo}}",
        "comment": "{{steps.repro.output.summary}}",
        "labels": "{{steps.triage.output.labels}}"
      }
    },
    {
      "id": "fix_and_open_pr",
      "type": "agent_task",
      "agent_role": "issue-fixer",
      "task_description": "When the fix label arrives, use a coding environment to implement the fix, run checks, and open a PR.",
      "output_key": "fix_result"
    },
    {
      "id": "notify_customer",
      "type": "action",
      "action_type": "send_customer_update",
      "action_config": {
        "issue_repo": "{{config.target_repo}}",
        "message": "We fixed the issue you reported. A build will be with you shortly."
      }
    }
  ]
}
```

### Installing a Workflow Template

```
User clicks [+ Add to Library] on a workflow template
  │
  ├── 1. Dependency check:
  │     ├── Are all required_skills in the library? If not → "Install these skills first: ..."
  │     ├── Are all required_connectors in the library? If not → "Install these connectors first: ..."
  │     └── Are all required_tools available? If not → "Missing tools: ..."
  │
  ├── 2. Configuration:
  │     ├── Show config_schema form (e.g., "Which Jira project?", "Which Slack channel?")
  │     ├── Show typed selectors from variable_schema / binding_schema
  │     ├── User picks from allowed resources already visible through assigned connectors and scope
  │     ├── User fills in non-sensitive workflow parameters
  │     └── Select scope (which agents/teams this workflow applies to)
  │
  ├── 3. Trigger registration:
  │     ├── Create workflow_installations record with resolved bindings + chosen home scope
  │     ├── Materialize workflow_triggers from template triggers onto that installation
  │     └── Triggers are initially disabled until admin activates
  │
  ├── 4. Security scan:
  │     ├── Workflow steps scanned same as skill instructions
  │     ├── Cross-step data flow analyzed for leaks (does data flow to unexpected places?)
  │     ├── External action targets validated
  │     └── Variable bindings verified: no unresolved free-text bindings for protected resources
  │
  ├── 5. Review + activate:
  │     ├── Admin reviews workflow steps, triggers, and security scan
  │     ├── Activates installation → triggers become live
  │     └── Workflow runs automatically when installation triggers fire
  │
  └── 6. Monitoring:
        ├── Each workflow run creates a parent task with child tasks per step
        ├── Visible in workflow run history
        └── Stats feed back into marketplace ratings
```

### Workflow vs Skill

| | Skill | Workflow Template |
|---|---|---|
| **Scope** | Single agent performs a task | Multiple agents, triggers, and actions orchestrated |
| **Trigger** | Agent decides to use it | Automatic — event-driven via trigger system |
| **Dependencies** | Requires tools | Requires skills + tools + connectors |
| **Execution** | Agent follows instructions | Platform orchestrates step-by-step |
| **Configuration** | Input parameters | Org-specific config (channels, projects, systems) |
| **Example** | "Extract action items from a transcript" | "When a sales call ends, extract items, update CRM, email participants, schedule follow-up" |

Skills are building blocks. Workflow templates compose them into automated pipelines.

### Workflow Template API

```
POST   /api/workflows                       — create workflow template
GET    /api/workflows                       — list workflows
GET    /api/workflows/{id}                  — get workflow detail
PATCH  /api/workflows/{id}                  — update workflow
DELETE /api/workflows/{id}                  — archive workflow

POST   /api/workflows/{id}/install          — create workflow installation
GET    /api/workflow-installations/{id}     — get installation detail
POST   /api/workflow-installations/{id}/activate  — enable materialized triggers
POST   /api/workflow-installations/{id}/pause     — disable materialized triggers
POST   /api/workflow-installations/{id}/run       — manual trigger (for testing)

GET    /api/workflow-installations/{id}/runs       — execution history
GET    /api/workflow-installations/{id}/runs/{rid} — specific run detail with step results
```

## 9. Generated Plugins

Some integrations will never fit cleanly into declarative OAuth + endpoint config. For those, Nessie supports generated plugins: real code produced from a platform template, built in an isolated coding environment, and executed in a sandboxed runner.

### Product Model

1. User describes the integration
2. Agent scaffolds a plugin from a controlled template
3. Plugin code is written in an isolated coding environment
4. Plugin package is built, scanned, and versioned
5. Plugin runs only in a sandbox until promoted
6. Reviewers can request changes or approve publication to broader scopes

### How Agents Build Plugins Reliably

Agents should not invent plugin architecture from scratch on a blank VM. The platform must give them a constrained build system.

Required building blocks:

- `template catalog` — curated plugin starter templates with metadata, required inputs, expected files, tests, and build commands
- `manifest schemas` — strict schemas for `plugin.json`, `config.schema.json`, `permissions.json`, action schemas, and UI metadata
- `plugin SDK` — platform-owned helpers for brokered actions, OAuth flows, storage, state, and UI bridge messaging
- `validation pipeline` — schema validation, dependency policy checks, static analysis, test execution, packaging, and review bundle creation
- `reference implementations` — approved example plugins by type

The build flow must be deterministic:

1. Select plugin template
2. Gather structured inputs
3. Scaffold files from template
4. Fill manifest/config/permissions through schema-aware generation
5. Generate implementation code only within template boundaries
6. Run tests and validators
7. Package artifact
8. Submit review bundle

Platform builder tools:

- `create_from_template(template_id, spec)`
- `validate_manifest(team)`
- `run_template_tests(template_id, team)`
- `package_plugin(team)`
- `submit_for_review(plugin_version_id)`

The agent therefore learns by using the platform’s template + SDK + validator loop, not by guessing the entire system design from prose.

### Plugin Lifecycle

Every generated plugin version moves through an explicit trust lifecycle:

- `draft` — editable by creator, not runnable outside the authoring environment
- `testing` — build/test run in private sandbox
- `private_sandbox` — creator can run it in isolated sandbox only
- `shared_unreviewed` — optionally visible to selected users/scopes, still sandbox-only
- `pending_review` — frozen for DevOps/security/platform review
- `changes_requested` — reviewer feedback sent back to creator in Nessie thread/DM
- `approved` — version approved for publication
- `published` — available in library for assigned scopes
- `revoked` — disabled for new runs, retained for audit

Approval is per version, not per plugin name. Any code change creates a new version that must be reviewed again unless explicitly fast-pathed for metadata-only edits.

### Review and Promotion

Review is split into two decisions:

- `distribution approval` — who may discover/assign the plugin
- `runtime approval` — where and how the plugin may execute

Possible runtime policies:

- `sandbox_only`
- `reviewed_sandbox`
- `reviewed_hardened`
- `trusted_internal`

Typical flow:

1. Creator submits plugin version for review
2. Nessie freezes source snapshot, manifest, dependency tree, permissions, domains, UI bundle, and test artifacts
3. DevOps/platform reviewer inspects code and requested capabilities
4. Reviewer either approves, approves with restrictions, or requests changes
5. Change requests are sent back to the creator through Nessie channels/DMs
6. Creator updates and resubmits a new version

### Plugin Schema

```
plugin_templates
  id               UUID PK
  name             TEXT
  slug             TEXT
  category         TEXT — "oauth_connector" | "cli_wrapper" | "html_widget" | "webhook_normalizer" | "custom"
  template_bundle_ref TEXT
  manifest_schema_ref TEXT
  sdk_version      TEXT
  test_harness_ref TEXT
  created_at       TIMESTAMPTZ

generated_plugins
  id               UUID PK
  organization_id  UUID FK → organizations
  name             TEXT
  slug             TEXT
  category         TEXT
  source           TEXT — "user_generated" | "platform" | "partner"
  home_scope_type  TEXT
  home_scope_id    TEXT
  created_by       UUID FK → users
  created_at       TIMESTAMPTZ
  updated_at       TIMESTAMPTZ

generated_plugin_versions
  id               UUID PK
  plugin_id        UUID FK → generated_plugins
  version          INT
  status           TEXT — draft/testing/private_sandbox/shared_unreviewed/pending_review/changes_requested/approved/published/revoked
  manifest_json    JSONB
  permissions_json JSONB
  dependency_tree  JSONB
  source_bundle_ref TEXT
  ui_bundle_ref    TEXT
  test_report_ref  TEXT
  runtime_policy   TEXT
  submitted_by     UUID FK → users
  reviewed_by      UUID FK → users
  reviewed_at      TIMESTAMPTZ
  created_at       TIMESTAMPTZ

plugin_reviews
  id               UUID PK
  plugin_version_id UUID FK → generated_plugin_versions
  reviewer_id      UUID FK → users
  decision         TEXT — approve/approve_with_restrictions/changes_requested/revoke
  review_thread_id UUID FK → threads
  notes            TEXT
  created_at       TIMESTAMPTZ
```

### Sandbox Enforcement

Generated plugins are never trusted as in-process code. They must not run inside the main API, worker, or realtime processes.

Hard sandbox requirements:

- separate runner process/container/microVM per execution
- read-only root filesystem
- writable scratch directory only
- plugin-scoped storage mount only
- no host Docker socket
- no access to platform source tree unless explicitly mounted for a coding job
- outbound network deny by default, then explicit allowlist
- CPU/memory/runtime limits
- short-lived execution token
- no direct database credentials
- no direct internal service credentials

All privileged actions go through a brokered runtime API:

- invoke declared action
- fetch allowed state
- read/write plugin-scoped storage
- request OAuth flow
- resolve explicitly bound secret refs

### Artifact Distribution and Runner Execution

Generated plugins are immutable artifacts, not node-local files. In multi-node deployments:

1. Build outputs are stored in central object storage
2. Control plane issues an execution lease for one exact plugin version
3. Selected runner fetches the artifact and policy bundle using the lease
4. Runner heartbeats during execution and reports completion back to control plane
5. UI bundles are served from versioned object storage, not the runner filesystem

This keeps plugin execution horizontally scalable without trusting any individual app node as the source of truth.

This is how we ensure sandboxing is real:

- policy is enforced by the runner and broker, not by prompt text
- plugin only receives least-privilege capabilities declared in its manifest and approved in review
- plugin cannot call arbitrary internal services or use arbitrary secrets

### Secrets and Credentials

Secrets are attached by reference and resolved at execution time:

- plugin manifest declares required secret bindings
- runtime injects only approved secret refs
- injection targets may be env var, temp file, SSH key, or cloud credential
- audit logs record secret ref usage and mount target, never plaintext secret values

If a plugin runs arbitrary code in a VM/container, broad credentials are forbidden. Use least-privilege credentials or brokered APIs instead.

### Plugin UI

Plugins may optionally publish a small HTML/JS interface:

- built as a static bundle
- stored as a versioned artifact
- rendered in a sandboxed iframe
- communicates with Nessie host only through a strict postMessage bridge

Allowed bridge actions:

- `get_state`
- `invoke_action`
- `save_config`
- `request_oauth`

The iframe does not get direct access to Nessie session cookies, DB state, or internal APIs.

---

## What Needs Full Design

1. **Marketplace search ranking** — how to rank results across three different capability types in a single search
2. **Capability recommendations** — "agents like yours also use..." based on role, existing capabilities, and usage patterns
3. **Bulk assignment** — assign a capability to all agents with a certain role in one action
4. **Capability bundles** — pre-packaged sets of MCP servers + skills + connectors for common use cases ("Sales Bundle", "DevOps Bundle")
5. **Version update notifications** — when a marketplace item has a new version, notify library owners
6. **Usage analytics dashboard** — per-capability usage, cost, success rate, agent adoption
7. **Capability conflict detection** — two library items that provide overlapping tools (e.g., two CRM connectors)
8. **Offline/degraded mode** — what happens to assigned capabilities when the underlying service is down
9. **Marketplace vendor portal** — for third-party developers to publish and manage their marketplace listings
10. **Capability cost estimation** — before adding to library, show estimated monthly cost based on org size and usage patterns
