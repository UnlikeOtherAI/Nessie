# Helper — Personal Agent Brief

> **Status: historical architecture brief.** This document describes the original single-user personal voice agent concept. The project has since evolved into a **multi-tenant, self-hosted agentic work platform** (Organisation → Team → Project → Channel — a team being the SSO's team, see [standards/team-model.md](standards/team-model.md) — with RBAC, approvals, audit trail, token ledger, MCP connector management, triggers/scheduling, video calling, and human work distribution). For the current implementation state, see [functionality.md](./functionality.md).

> **Voice layer note:** The brief references both Minimax (in the voice mode section) and OpenAI Realtime API (in the architecture section) — this contradiction reflects the exploratory state of the original brief. The shipping codebase uses OpenAI Realtime API in the legacy macOS client only; voice is not implemented in the `api/` server stack.

## Shared team archive (2026-11-07)

Advanced → Danger archives the selected shared UOA team across connected
products after two confirmations. Billing stops and access is revoked;
permanent deletion remains on hold. UOA owns the lifecycle and archive intent.
The [team archive contract](testing/team-archives.md) describes authority,
signed-out recovery and the upstream deployment prerequisite.

## Public MCP catalog (2026-10-13)

Public MCP discovery now uses the separate public Nessie source catalog, with
independent approval and authorship evidence. Its operating contract is
[public catalog](standards/mcp-public-catalog.md); the other repository-improvement
tracks remain research proposals.

## Agent email direction (2026-10-13, revised 2026-11-23)

Every persistent agent has its own address, `{mailboxId}@agent.nessie.works`,
sending as `{agent name} - {team name}`. Receiving is off until a manager turns
it on and then admits only the team and the senders the mailbox allows; Jev
screens every received message for prompt injection before anything reads it,
and holds flagged mail in Quarantine. Permission to send is separate, and every
agent email waits for a person's Send. Jev applies user-authored instructions
before an incoming email wakes the main agent. Inbox text is searchable through
embeddings. Spam and Quarantine have no embeddings and expire after seven days. [Email](emails.md) owns the complete
contract, infrastructure decisions and delivery status.

## Personal Kelpie research direction (2026-10-11)

Kelpie installations signed into the same UOA account should appear automatically
in Nessie's selected team, including phones used remotely from an iPad web shell.
An outbound authenticated connection supports visible browser control and exact
device selection without an executor. Research prefers a ready personal Kelpie;
an available on-device model may collect bounded facts asynchronously and resume
the originating conversation. Availability, pause, cancellation and source/team
privacy remain explicit. See the [implementation plan](plans/2026-10-11-kelpie-account-connect.md)
and [connectivity contract](standards/kelpie-connectivity.md) for delivery status.

Kelpie also supplies a reusable native SDK with its complete browser UI, tabs,
settings, profiles, automation and six existing C++ libraries. Standalone apps
own only their platform launch, branding, permissions and packaging. Nessie embeds
that SDK on macOS, iOS, Android and Windows, sharing only its current UOA session;
Linux retains a separate standalone UI sharing the C++ core. Window/scene ownership
and production verification follow the [embedding plan](plans/2026-11-08-embedded-kelpie.md).

## Customer communication direction (2026-09-28)

Clients is the planned home for shared customer conversations,
channel accounts and numbers, staff/agent ownership, grounded automatic replies,
knowledge learning and broadcasts, with a permanent doorway to the existing
live Mailboxes surface. Customer records use the existing DeepCRM headless
service, linked automatically to the selected UOA team through one customer UI;
Nessie does not create a competing CRM store. Existing Tasks, agents, documents,
dashboards and navigation remain the owning systems. The
[Clients plan](plans/2026-09-28-comms/overview.md) records the inspected Respond.io
workflow, interface, integration boundaries and delivery gates. This is planned
work, not a claim that the section or DeepCRM bridge has shipped.
The Clients menu has standalone Dashboard, Businesses, Locations and Channels
items. Inbox and Contacts are disclosure sections; Mailboxes is a section of
its own, one row per mailbox the reader has connected. Knowledge and agent tools stay in their existing homes.
The [completed rich profile brief](done/2026-09-30-rich-client-profiles.md) records the shared
CRM editor for native business/location structures, affiliations, hours, financial
observations, addresses, socials and custom schemas, preserving provider authority.
The [navigation review](plans/2026-09-28-comms/navigation-review.md) records the
user-job audit, independent reviews and their concrete corrections.

Customer services let a channel manager define a typed job that runs separately
from the customer's conversation, using only its named app, browser origins or
calendar. Outreach lets a manager review one frozen audience and message per
language before sending a batch on a channel. WhatsApp template approval is
prepared here; WhatsApp delivery remains a separate channel integration. The
[services standard](standards/clients-services.md) and
[outreach standard](standards/outreach.md) own these contracts and their gates.

DeepCRM is the only CRM storage provider. There is no CRM onboarding or provider
choice. HubSpot remains an agent connector: agents may orchestrate authorized
transfers between it and DeepCRM. The dedicated HubSpot sync page, runtime routes
and direct import/consent paths are retired; historical data is retained.
[HubSpot](hubspot-sync.md) records this boundary.

Personal record watches use an eye in each DeepCRM record header. People choose
all, structural, significant or custom saved changes and direct matches to their
Personal Assistant conversation or an eligible agent. DeepCRM supplies the native
record event feed; Nessie owns personal criteria and delivery inside the selected
team. [Record watches](standards/crm-record-watches.md) defines the contract.

## Knowledge-work cooperation direction (2026-09-28)

The [cooperation plan](plans/2026-09-28-outcome-led-agent-cooperation.md)
extends designed specialists and temporary workers to general outcome-led
work, with admin-curated model profiles and a default Delivery Manager when
no suitable lead exists. Review a new team's concrete setup, access/action
scope and estimated cost/budget once, then execute within that agreement
without repeated team approvals. Meaning remains model-judged, with Jev for
supported classifications and no regex/keyword interpretation of requests.
The [cooperation runtime](standards/outcome-cooperation.md) implements durable
jobs, bounded Manager–Designer collaboration, exact setup approval, curated
profile revisions, job-only specialists, access recovery, original-chat
delivery and saving a reusable team without activating recurring work.
Provider-specific workflows and live-model quality evaluations remain separate.

## Current executor distribution scope

The executor is installed through Homebrew on Apple Silicon macOS, native APT
and RPM packages on x86_64 Linux, and WinGet for the signed Windows connector.
Homebrew also installs the Mac desktop and standalone executor apps. Every team
has separate resource permissions stored only on the computer; Nessie controls
access within the team. [Installation](running-the-apps/executor-cli.md) and
[release operations](releasing-executor-packages.md) own the details.

Executor source and standalone releases belong to the public
[`UnlikeOtherAI/nessie-computer`](https://github.com/UnlikeOtherAI/nessie-computer)
repository under [its own licence](../executor/LICENSE). Nessie pins a source
revision and distributes the platform under the [Nessie Source License](../LICENSE). The [repository and update plan](plans/2026-11-05-executor-public-repository.md)
defines default-on automatic updates, a persistent local opt-out and new-version
prompts. Automatic installation and its local controls are not released yet.

## Current SSO identity invariant

For every deployment that uses UnlikeOtherAI (UOA) SSO, UOA is the sole
authority and durable server-side store for human identity, authentication factors,
profiles, organisation and team membership, and invitations.

- Nessie must use the SSO API to read team directories and to create, resend,
  revoke, approve, decline, and accept invitations. Team matching is by the
  UOA subject and the UOA organisation/team identifiers returned by that API.
- Nessie must not create local-password accounts or persist duplicate UOA
  emails, display names, avatars, profiles, memberships, or invitation state
  on its servers. It may retain server-side only the stable UOA subject/reference, genuinely
  product-specific extension data, and an encrypted scoped rotating UOA
  refresh token or opaque session handle when required as an OAuth relying
  party. That material is not a local credential or identity authority.
- UOA's organisation and team structure maps **1:1** into Nessie: one UOA
  organisation is one Nessie `Organization`, bound by the stable UOA
  organisation id (`Organization.externalOrgId`), and one UOA **team** is one
  **team** inside that organisation; Projects and Channels are Nessie's
  own and live inside a team
  ([standards/team-model.md](standards/team-model.md)). Flattening
  several UOA organisations into one local container — or keeping any second
  server-side copy of the org hierarchy — is the same violation as duplicating
  identity rows, and gets the same remedy: an API-backed refactor and a data
  migration, never a compatibility copy. A local install with no IdP keeps one
  unbound organisation (`externalOrgId` null). Model and migration:
  [plans/2026-08-15-uoa-org-tenancy.md](./plans/2026-08-15-uoa-org-tenancy.md).
- Server-side reuse of SSO responses is limited to a bounded in-memory,
  non-authoritative performance cache; it must honour SSO revocation and
  freshness requirements.
- Client-side persistence on the person's computer is allowed, including
  localStorage snapshots of UOA-owned profiles, organisation/team information
  and memberships for startup display or other client caching. These snapshots
  are non-authoritative, must reconcile with UOA-backed responses, and must
  never grant access or override revocation. The prohibition concerns duplicate
  identity stores between servers, not client-side caching.
- UOA owns the ecosystem-wide `global.locale` user setting for SSO accounts.
  Nessie reads and writes it through the UOA settings API and keeps no durable
  server-side copy; see [localization](standards/localization.md).
- Any agent that finds a duplicate server-side identity store, local membership authority,
  or proposed compatibility copy must flag it to the developer and plan an
  API-backed refactor and migration instead of extending the duplicate store.

## Agent knowledge and learning direction (2026-09-08)

The forward product goal is an agent whose personality, working rules,
templates, examples, experiences and procedures are visible, versioned Markdown
documents in its Documents surface. Authorized conversation history remains
recoverable through hybrid retrieval, and ordinary work/corrections drive
evidence-grounded learning. Keep checklists; replace the recording-first routine
UX with natural-language procedure distillation. Implementation, privacy gates
and the Nessie/deep.agent boundary are specified in the
[agent documents and learning plan](plans/2026-09-08-agent-documents-and-learning.md).
This is planned work, not a claim that the learning loop has shipped.

## Executor sharing (2026-09-25)

An executor's owner directly assigns agents and shares use with people,
projects or the current team. People may be made administrators; project and
whole-team sharing also exposes management to that team's administrators.
Machine capabilities require no review. See [executor sharing](standards/executor-sharing.md).

Folder and command permissions are owned and enforced on the executor machine,
separately for each paired team; Nessie controls who may use it. The CLI and
matching macOS/Windows consoles use machine-issued pairing codes. See
[local executor controls](executor-local-controls.md).

Existing Codex/Claude session control covers all three CLI executors
(macOS, Windows, Linux) and both GUI executors (macOS, Windows). Existing
executor authorization is sufficient, with one default-on local toggle to
disable the feature; no additional session grants or consent flow. Codex uses
its native queue; Claude Push requires its native channel connection. Unsupported
controls remain explicit. See [existing coding sessions](plans/2026-09-26-existing-coding-sessions/overview.md)
and the [native verification matrix](plans/2026-09-26-existing-coding-sessions/verification.md).

## Personal ChatGPT agents direction (2026-10-13)

The approved [executor ChatGPT plan](plans/2026-10-13-executor-chatgpt.md) moves
ChatGPT authentication and inference onto the person's computer for their private
agents and sole-reader personal assistant. Team/shared agents cannot spend that
personal allowance. OpenAI performs the cloud inference; Nessie adds no inference
fee. Activation in local, self-hosted and hosted deployments requires verified
native launch and credential custody, complete disclosure/accounting consumers
and reachable UI. New named connections use the personal Codex/OpenClaw OAuth
flow clarified on 10 November: the computer owns a fresh grant and all OpenAI
requests; the Nessie server schedules work and receives replies. A signed-in
plan and the terminals, coding tools and custom programs agents start share the
computer: through Nessie Computer 1.0.40 a plan kept them off it, and that fence
was removed (Ondrej, 11 November 2026; the executor's `SECURITY.md`). Server-side Codex authentication is retired without changing the
other personal provider connections.

The installed Linux mock journey passed on 2026-10-14, including a private
streamed answer, personal attribution with zero inference fee, crash/restart
without replay, unknown usage, original receipt recovery, disconnect and unpair.
Windows/macOS activation, background authorization and real OpenAI login remain
unverified scope; see the plan and its installed evidence before treating this
as a completed multiplatform capability.

## Local model agents direction (2026-09-20)

An existing agent may explicitly use an installed Ollama model through a paired
executor or directly while Nessie Desktop runs on macOS, Windows or Linux.
Administrators enable the capability for a person or team; the computer's
custodian separately consents to processing that agent's input. Agent
online/offline availability remains distinct from human identity and presence.
The [local Ollama agents plan](plans/2026-09-20-local-ollama-agents/overview.md)
defines the implementation, privacy boundaries, friendly automatic discovery,
and decision-based UI inventory. This is planned work, with no automatic cloud
fallback, and creates no UOA identity or membership copies.

## Channel decision automation (2026-09-21)

Channels can use Jev through Ledger to choose among named outcomes for response
engagement, acknowledgements, reply detail and custom decisions. Configured
outcomes can ask a bound agent to record decisions, update documentation or do
other authorized work. The classifier chooses; a normal agent run performs
the work. A room's Details and the Personal Assistant share one policy and
its authorization rules. See the
[channel decision policy standard](standards/channel-decision-policy.md).

## Reusable specialist teams (2026-09-28)

The Agent Designer configures ordinary reusable agents as a team of
specialists available to a coordinator, each retaining its own instructions,
model, documents and tools. Coordinators discover their authorized colleague
roster, assign isolated work and resume automatically to review its results,
including nested work and dependencies. Relationships, assignments and job
supervision follow the [specialist-team standard](standards/specialist-teams.md).
The
[delegation review and requirements](plans/2026-09-28-agent-delegation-review.md)
record the original audit and acceptance requirements; its implementation
status distinguishes automated verification from remaining live-model evaluation.
Temporary workers remain available to coordinators and invoked specialists:
specialization adds reusable colleagues while preserving temporary branching.
The Designer presents the team as a Mermaid diagram in chat; the same diagram
and relationship editor live in the agent's Sub-agents tab, making coordination
and nested specialist relationships visible. The plan's rendered chart is the
visual reference, with temporary job branches distinguished from the saved team.

Before building, the Designer discovers existing work systems and proposes the
complete operating setup in a review card with an expandable diagram thumbnail.
The plan includes internal/external systems, source-of-truth and import/sync
choices, browser or connector paths, event or scheduled activation, and visible
readiness gaps. Reviewing creates no setup; applying rechecks current facts and
uses the reviewed choices. See [operating proposals](standards/agent-design-proposals.md).

## Original vision

A personal AI agent that lives on your Mac, voice-first but keyboard-capable. You talk to it, it talks back. When you need deep research done across your computer, it spins up a sub-agent to do the work. When you're in keyboard mode, it types into whatever app you're using — no UI, no interruption, just you and the machine working together.

The feel: **Jarvis meets terminal**. Ambient, omnipresent, ready.

## Core Modes

### Voice Mode (Primary)
- You speak → audio streamed to **Minimax** in real-time
- Minimax responds with voice → played back to you immediately
- Low latency is critical — this must feel like a conversation, not a walkie-talkie
- Push-to-talk or always-listening (configurable)

### Keyboard Mode
- Agent types your spoken/written commands into the **currently active app**
- Uses macOS input injection — no clipboard hacking
- Works with any text field in any app
- Activated via hotkey or voice command

### Research Mode (Sub-agent)
- Triggered when you ask for something that needs deep investigation
- Spawns a **text-mode sub-agent** that can:
  - Read files on the filesystem
  - Search the web
  - Run terminal commands
  - Browse the codebase or documents
- Sub-agent reports back when done, then you can discuss findings via voice

## Architecture

```
[You] ←→ [Voice Layer (???)] ←→ [Orchestrator Agent] ←→ [Sub-Agents]
                                                      ↓
                                              [Tool Layer]
                                              - File read/write
                                              - Bash commands
                                              - File find
                                              - Web search
```

### Voice Layer
- Handles audio input/output only
- Streams voice to/from **OpenAI Realtime API** (`gpt-realtime-1.5`)
- True voice-to-voice: audio in → audio out (single model, WebSocket/WebRTC)
- Sub-250ms latency, streaming audio chunks
- No STT/TTS split — model handles speech understanding and generation natively
- Fallback: Minimax TTS for voice output if OpenAI voice quality is preferred

### Orchestrator Agent (Main Agent)
- **Central coordinator, always running**
- Receives text context from voice layer (after OpenAI Realtime transcribes)
- Decides what to do: respond vocally, inject to app, or spawn sub-agent
- **Spawns and manages all sub-agents** — can spin up multiple simultaneously
- **Owns the tool layer** — orchestrates which tools are available to which agents
- **Sub-agents run via `max`** — MiniMax-powered Claude (ANTHROPIC_BASE_URL=https://api.minimax.io/anthropic, token=$MINIMAX_API_KEY)
- Maintains conversation context and memory across sessions
- Handles input injection coordination with active app detection
- Subscribes to audio state (listening, speaking, idle)

### Sub-Agents
- **Created and managed by orchestrator** — spawned on demand, killed when done
- Run via `max` CLI (MiniMax API, Anthropic-compatible)
- Can run multiple concurrently (pool or parallel)
- Each sub-agent gets tools + task context from orchestrator
- Report results back to orchestrator when complete
- Types: research, file-work, bash-work, search — or custom per task

### Tool Layer (Available to all agents)
The orchestrator manages tool access — assigns tools to sub-agents based on task needs.

#### Tool Interface
Inspired by Claude Code's tool architecture. Each tool implements a unified interface:

```typescript
interface Tool<Input, Output, Progress> {
  name: string
  inputSchema: ZodSchema<Input>
  call(args: Input, context: ToolUseContext): Promise<ToolResult<Output>>
  description(args: Input): Promise<string>
  isConcurrencySafe(input: Input): boolean   // can run in parallel with other tools
  isReadOnly(input: Input): boolean         // doesn't modify system state
  isDestructive?(input: Input): boolean      // irreversible operations
  renderToolResultMessage(output: Output): ReactNode
  renderToolUseMessage(input: Partial<Input>): ReactNode
}
```

Built with a `buildTool()` factory that supplies sensible defaults:
- `isEnabled` → true
- `isConcurrencySafe` → false (assume not safe by default)
- `isReadOnly` → false (assume writes)
- `isDestructive` → false
- `checkPermissions` → allow (defer to permission system)

#### ToolUseContext
Rich context passed to every tool call:
- `abortController` — cancellation support
- `getAppState() / setAppState()` — shared state
- `messages` — conversation history
- `options.tools` — available tools registry
- `options.mcpClients` — MCP server connections

#### Tool Orchestration
`runTools()` orchestrates tool execution:
1. Partition tools into batches: read-only tools run concurrently, write tools run serially
2. Execute each batch, yield progress messages and results
3. Run pre/post tool hooks (permission checks, logging)

#### Tool Execution Flow
```
runToolUse(toolUse, context)
  → validateInput()       // Zod schema validation
  → checkPermissions()    // permission system
  → runPreToolUseHooks()  // pre-execution hooks
  → tool.call()           // actual tool execution
  → runPostToolUseHooks() // post-execution hooks
  → renderToolResultMessage() // UI rendering
```

#### Core Tools
- **File read/write** — read and write files on filesystem
- **Bash** — execute shell commands
- **File find** — locate files by name/content on disk
- **Web search** — search internet for information

## Interaction Flow

```
[Voice in]
    → OpenAI Realtime API (audio WebSocket)
    → Orchestrator receives context + audio response
    → Orchestrator decides action:
        → [Voice response] → streamed back via Realtime API
        → [Inject to app] → finds active app, types text
        → [Spawn sub-agent] → assigns tools + task, sub-agent works
    → Orchestrator waits for sub-agent results
    → Synthesizes final response → voice out via Realtime API
```

## Native macOS App

### Layout
```
┌─────────────────────────────────────────────────────┐
│ [≡]  Helper                              [🎤] [⚙]  │  ← Title bar
├────────────┬────────────────────────────────────────┤
│            │                                        │
│  AGENTS    │          Chat Interface                │
│            │                                        │
│ ┌────────┐ │  ┌─────────────────────────────────┐  │
│ │Agent 1 │ │  │ Assistant message bubble        │  │
│ └────────┘ │  └─────────────────────────────────┘  │
│ ┌────────┐ │                                        │
│ │Agent 2 │ │  ┌─────────────────────────────────┐  │
│ └────────┘ │  │ User message bubble             │  │
│ ┌────────┐ │  └─────────────────────────────────┘  │
│ │Agent 3 │ │                                        │
│ └────────┘ │                                        │
│            │                                        │
│ ────────── │  ┌─────────────────────────────────┐  │
│ + New Agent│  │ Type a message...          [⏎] │  │
│            │  └─────────────────────────────────┘  │
├────────────┴────────────────────────────────────────┤
│ [🔴 Online / 🟢 Offline]   "Hey Agent" ready       │  ← Status bar
└─────────────────────────────────────────────────────┘
```

- **Left sidebar** — list of agents (user's personal agents + sub-agents)
- **Main chat** — conversation with selected agent
- **Text input** — bottom, with send button
- **Voice toggle** — activate speech mode in-app
- **Status bar** — online/offline indicator, hotword status

### Hotword Detection (Offline)
- Always-listening wake word processed **locally on-device** (no network)
- User configurable name (default: "Hey Agent")
- When detected:
  1. Local wake word triggers → app activates
  2. Voice mode starts automatically
  3. Audio streams to Minimax
  4. Minimax responds → played back to user
- Uses Apple Silicon ANE or equivalent for low-power wake word

### Voice Activation States
| State | Indicator | Behavior |
|-------|-----------|----------|
| Idle | Gray mic | Waiting for hotword or manual activate |
| Listening | Pulsing red | Hotword detected, capturing voice |
| Speaking | Animated wave | Minimax responding via voice |
| Offline | Red dot | No network — voice disabled, text only |

### Online / Offline Detector
- Monitors network connectivity continuously
- When offline:
  - Status bar shows red indicator
  - Voice mode disabled (requires Minimax API)
  - Text chat still functional
  - Sub-agents with local tools still work
- When online: green indicator, full functionality

## Key Capabilities

1. **Real-time voice-to-voice** via Minimax (voice layer only)
2. **Hotword detection** — "Hey Agent" wakes locally, no network required
3. **Input injection** — send text to any macOS text field
4. **Multi-agent orchestration** — spawn/manage multiple sub-agents
5. **Tool layer** — file, bash, search, find available to all agents
6. **Context awareness** — knows what's on screen / what app is active
7. **Offline detector** — network monitoring, graceful degradation
8. **Native macOS UI** — sidebar agents, chat interface, voice toggle

## Out of Scope (MVP)

- Mobile companion app
- Multi-user / shared devices
- Cloud sync of conversation history

## Open Questions

### Voice-to-Voice — RESOLVED
- **OpenAI Realtime API** (`gpt-4o-realtime-preview`) — true audio-in/audio-out via WebSocket, single model handles everything
- Latency: ~200-300ms end-to-end
- Must verify: pricing, rate limits, audio format support (PCM 24kHz)
- Fallback voice: Minimax TTS for output only if needed

### Other Open Questions
- Sub-agent communication — IPC socket, file-based, or stdout capture
- Tool schema format — Zod vs JSON Schema for tool input validation
- Progress reporting — streaming progress vs polling for long-running tools
- Hotword engine — Apple Speech framework, ANE, or Porcupine/brownie for local wake word?

## Customer billing

One organisation billing page must show the bill accrued as of now, confirmed credits, top-up and automatic top-up together, with subscription actions and history reachable there. UOA admits active organisation owners/admins to organisation billing and owns one LIVE/Sandbox policy per organisation. Team-only admins receive their own selected team’s read-only usage; ordinary members retain only nonfinancial Ask for credits recovery. See [organisation billing](standards/organisation-billing.md).
