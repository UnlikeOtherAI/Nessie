# Team and personal browser sessions for agents

Date: 2026-10-01, rewritten 2026-10-02. Status: design, not implemented.

Everything below sits inside one team: the selected team is the data boundary
([team model](../standards/team-model.md#the-team-is-the-data-boundary)), and
for an agent run it is the owning team of the run's channel. Browser routes
enforce it through the shared access predicates, as every area must.

## Requested outcome

An agent given the browser can use it without being the Personal Assistant,
keep its own tabs, and use logins someone already made, without signing in
again for each agent. One grant is enough: no repeated prompts for the same
permission, and an unloaded tool is never mistaken for a missing login.

## The model

Two kinds of browser session, both inside one team:

- **Team session.** One per team; its logins are shared team-wide and every
  agent in the team can use it.
- **Personal session.** One per person per team; usable only by that
  person's personal (private) agents and by global agents (Personal
  Assistant, Agent Designer, dashboard designer, …), and only in that
  person's private conversation.

| Agent | Team session | Personal session |
| --- | --- | --- |
| Team agent, anywhere, including a private chat with a person | yes | never |
| A person's personal agent, or a global agent, in that person's private conversation | yes | that person's |
| A personal or global agent in a shared room | yes | no |

- An agent with both says which one it opens a tab in
  (`session: personal | team`); the default is personal in a private
  conversation, team elsewhere. There is no third, throwaway kind.
- Each agent has its own tabs in the session it uses, keeps them open, comes
  back to them and switches between them. Tabs belong to an agent *within one
  session*, never to the agent alone: a global agent is one row per
  organisation, so agent-keyed tabs would follow it across teams. Agents
  share a session's login state (signing out of a site signs out every agent
  in that session), never each other's tabs.
- **Tabs are not a confidentiality boundary.** Any agent allowed in a session
  can open the same signed-in site itself. Separate tabs keep agents from
  disturbing each other's work, not from each other's accounts; whoever may
  use a session may use every login in it.
- One grant covers every browser verb. A revoked grant is refused at the next
  call and never silently falls back to another session or an unsigned one.
- The API decides access on the requesting person's rights, never on the
  model's word; a scheduled or triggered run acts for the person who set it
  up. A session from another team answers exactly as a missing one.
- Logins are never reused across teams. Importing cookies from local Chrome
  or Safari is out of scope; where today's selected-site Chrome import
  (`cookie-import.ts`) lands after step 2 is decided with that feature.

## What main does today

Read from the source on `main`, not from a live account or conversation.

| Fact | Evidence |
| --- | --- |
| Connecting a browser account grants no agent anything. | The six verbs (Open, Observe, Act, Close, Download, Request sign-in) in `packages/runtime/src/builtin-browser-tools.ts` each set `requiresExplicitGrant`. Keep that boundary. |
| Every login store belongs to one agent; nothing is shared between agents and there is no team session. | `AgentBrowser` in `api/prisma/schema.prisma` is keyed by organisation, agent, connection and person (`principalUserId`), with no team. Its partial uniques are `agent_browsers_active_shared_key` and `agent_browsers_active_principal_key`. |
| Whose store an agent opens depends on the agent kind. | `principalForBrowser` in `packages/browser-cloud/src/agent-browser.ts`: a global (system-managed) agent gets the requesting person's store, a private agent its owner's, a team agent one store of its own with no person. `ensureAgentBrowser` receives the run's `teamId` but uses it only to choose the connection. |
| Team logins do not exist, on purpose. | In `agent-browser-access.ts`, `recordAgentBrowserLogin` refuses a human sign-in into a store with no person, and a person-less store that already holds one is `legacy_team_human` and refused sensitive use. The rule followed one person's Gmail reaching every colleague's assistant (schema comment on `principalUserId`). `userMayClaimCloudBrowserSessionControl` (`session-control.ts`) lets a person drive a browser only in their one-person private home. |
| Shared browser state never lives on a person's account. | `resolveDurableBrowserConnection` (`agent-browser.ts`) never creates shared state on an individual's connection; a store stays pinned to the connection whose account holds its context (`AgentBrowser.connectionId`). |
| The database allows one live session per run and per store. | `cloud_browser_sessions_live_run_key` and `cloud_browser_sessions_live_agent_browser_key` (migration `20260909110000_browser_unknown_session_guard`). Open's description says the agent's own browser "can only be open in one run at a time". |
| Open defaults to a throwaway browser. | Open's `mode` defaults to `ephemeral`; `worker/src/run/browser-cloud/browser-tools.ts` uses the saved store only for `mode === 'mine'`. |
| Private conversation content blocks the browser for every agent but the Personal Assistant. | `worker/src/run/execute/private-conversation-write-gate.ts` closes `browser_open` and `browser_act` once a run has consumed private conversation sources and `agentKind === 'shared'`. `AgentKind` is only `shared` or `personal_assistant`, so the Agent Designer and other global agents are blocked too. `tool-authorization.ts` applies it before any browser code runs. |
| The CDP client drives one selected page per connection. | `attachToPage` in `packages/browser-cloud/src/cdp-client.ts` sets a default page session; `worker/src/run/browser-cloud/session-pool.ts` caches one connection per session row. The target-scoped pieces exist with no production caller yet: `attachToTarget`, `targets()` with `openerId`, `onTargetEvent`, and `createBrowserPageClient` in `target-page.ts`. |
| Saved tabs and human tab switching exist, per store. | `agent-browser-tabs.ts` saves and restores up to twelve tabs (`AGENT_BROWSER_TAB_LIMIT`) as `AgentBrowserTab` rows on the store; `snapshotBrowserTabs` enumerates and screenshots every page in the browser. `api/src/routes/browser-cloud-canvas.ts` lists targets and `browser-cloud-live-session.ts` (`switch_tab`) switches them for the human viewer. |
| Agents have no tab tools. | `browser_act` speaks navigate, click, type, press and scroll (`browser-actions.ts`); nothing lists, opens, selects or closes a tab. |
| Human and worker commands on one session are already serialized. | `withCloudBrowserSessionControlLock` in `packages/browser-cloud/src/session-control.ts`. |
| An unloaded tool is not reported as missing. | `worker/src/run/execute/catalog-dispatch.ts` returns separate correctable results for an absent operation and an available but unloaded one, each saying credentials are not the problem. |
| Observations carry a disclosure scope. | `browserDisclosureScope` in `worker/src/run/browser-cloud/browser-tool-access.ts`: the person's user scope for a person's store, the agent's scope otherwise. |
| Temporary personal access is a run-bound workaround. | `personal-access-grant.ts` (`BrowserPersonalAccessGrant`) admits a selected-origin session of at most fifteen minutes with no saved context, only in a one-person private home (`private-browser-home.ts`). |

## Provider constraint

[Browserbase Contexts](https://docs.browserbase.com/platform/browser/core-features/contexts)
keep cookies and site storage between sessions. Changes are saved when a
session closes, and the documentation advises against simultaneous sessions
on one context because sites may force a logout. Reusing a context ID is not
live cookie sharing between two browsers.

The **login store** is the persistent context (an `AgentBrowser` row and its
Browserbase Context); the **live browser** is a provider session running on
it (`CloudBrowserSession`). A team or personal session here is one login
store with at most one live browser at a time. Each agent running its own
live browser over the shared store would be simpler, but the provider
advises against it, so agents share the **one live browser**, each in its
own tabs, which share cookies natively. Never copy cookies between live
browsers or through the model, and never run two persisted live browsers on
one store. The [live provider proof](../testing/personal-browser-provider-proof.md)
shows the primitive: tabs in one live browser share a cookie, commands and
frames stay on their own tab, and popups report their opener.

## Rules that hold in every step

- **No browser internals for the model.** Tabs are opaque handles resolved
  only among the calling agent's own tabs. No script evaluation, raw CDP,
  selectors, cookie reads or provider live-view URLs; the closed page grammar
  stays.
- **Distinct failures.** Results tell apart an absent tool, an unloaded tool
  (naming the `tool_catalog` load), no connection, a rejected credential, a
  revoked grant, a session someone else is driving, an expired session and a
  closed tab.
- **The private-conversation block lifts only on the personal session**, and
  only when its owner wrote every private message the agent read. On the
  team session it stays as it is.
- **Existing surfaces.** The Access tab grants the browser
  (`AgentAccessTab.tsx`); the conversation's Browser rail (`ChatToolRail.tsx`),
  canvas and tab strip show the agent's tabs; the sign-in card hands a site
  to a person. No new settings page; labels change in all seven locales.

## Build order

Each step is one PR and leaves a person with something they can reach.

1. **One team session per team.** *Gain:* every agent in a team opens the
   same team browser; a site signed into once is signed in for all of them.
   A shared team login is a new grant, not a storage change: it enters the
   team session only when the person signing in confirms on the sign-in card
   that it will be usable by every agent in the team, and the login records
   who confirmed it. Team membership alone is not that consent. The signer
   and an organisation owner or admin can remove it; today that is a reset
   of the whole team session (`resetAgentBrowser`), since per-site removal
   does not exist. One agent uses the session at a time at first; a second
   gets the existing `SESSION_ALREADY_OPEN` result. *Files:*
   `api/prisma/schema.prisma` and a migration (`AgentBrowser` gains `teamId`
   and a session kind, `team` or `personal`; a team session names no agent
   and no person), `agent-browser.ts` (resolve it from the run's team),
   `agent-browser-access.ts` (`recordAgentBrowserLogin` accepts a confirmed
   team login instead of refusing), `session-control.ts`, `browser-tools.ts`,
   the sign-in card in `admin/src/components/features/browser-cloud/`.
   Existing team-agent stores are unsigned or quarantined; quarantined
   logins are never upgraded, so the team session starts empty and those
   stores retire through `agent-browser-retirement.ts`.
2. **One personal session per person per team, and the `session` choice.**
   *Gain:* a person's Personal Assistant, global agents and personal agents,
   working in that person's private conversation in this team, share that
   person's logins. A personal agent in a shared room gets only the team
   session, so someone else's message there cannot steer its owner's logins;
   the private home is checked for the session's team too
   (`isPrivateBrowserHome` keys are organisation-wide today). Open takes
   `session: personal | team` in place of `mode`; a run may hold one live
   browser in each kind of session. The private-conversation block lifts on
   the personal session as above. One switch on the Access tab grants
   every browser verb. Personal observations keep the person's user
   disclosure scope. *Files:* the schema (a personal session is team plus
   person), `agent-browser.ts` (`principalForBrowser` becomes the table
   above), `builtin-browser-tools.ts`, `private-conversation-write-gate.ts`,
   `tool-authorization.ts`, `browser-tool-access.ts`, `AgentAccessTab.tsx`,
   `MyBrowserLoginsPanel.tsx`.
3. **Several agents at once, each in its own tabs.** *Gain:* two agents work
   in one session at the same time without disturbing each other. One live
   browser per store stays, but it stops belonging to one run
   (`CloudBrowserSession.runId`): runs attach to it, and the pooled
   connection gives each agent's tab its own page channel instead of one
   selected page (`createBrowserPageClient`, `attachToTarget`). A popup
   belongs to the agent whose tab opened it (`openerId`, `onTargetEvent`);
   `withCloudBrowserSessionControlLock` keeps commands in order. Isolation
   is enforced, not displayed: enumeration, capture, attach, navigate, close,
   popups and human control all reach only the agent's own tabs, so
   `snapshotBrowserTabs` captures the agent's tab list instead of every page,
   and browser-wide CDP stays with the controller. Saved tabs
   (`AgentBrowserTab`) are keyed by agent and session. The origin gate's
   "holds cookies for" stays per session, "has visited a signed-in site"
   becomes per agent. Closing an agent's browser closes its tabs; the live
   browser closes when its last agent leaves. *Files:*
   `cdp-client.ts`, `target-page.ts`, `session-admission.ts`,
   `session-release.ts`, `session-pool.ts`, `agent-browser-tabs.ts`,
   `act-approval-gate.ts`, the canvas and live-session routes.
4. **Tab tools.** *Gain:* an agent lists, opens, selects and closes its own
   tabs by opaque handle and finds them again on its next run; another
   agent's handle answers as a missing tab. *Files:*
   `builtin-browser-tools.ts`, `packages/schemas/src/executor.ts`,
   `browser-actions.ts`, `browser-tools.ts`, `agent-browser-tabs.ts`.
5. **Signing in saves into the chosen session and resumes the run.** *Gain:*
   the card names the session the login will be saved in, the person signs
   in once, and the waiting run carries on; the session's other agents reuse
   the login. The run-bound temporary access (`BrowserPersonalAccessGrant`,
   `personal-access-grant.ts`) has no remaining purpose and is removed.
   *Files:* `worker/src/run/browser-cloud/login-request.ts`,
   `api/src/services/browser-login-card-selection.ts`, `resume.ts`,
   `api/src/routes/browser-personal-access.ts`.

## Open decision

Existing Personal Assistant, global-agent and private-agent login stores
belong to a person but have no team. **Proposal:** they attach to the
organisation's oldest team as that person's personal session, and other teams
start empty. Where a person has several such stores, the most recently used
one is kept and the rest retire; any login lost that way comes back through
the sign-in card.

## Acceptance

- A team login is saved only after the signer's confirmation; without it the
  sign-in is refused.
- Two agents of one team share a team login at once, keep separate tabs, and
  survive one of them closing its browser; neither ever sees the other's tabs
  in a list, capture, screenshot or the viewer.
- A person's Personal Assistant and personal agent share that person's login
  in their private conversation; another person's agents, a team agent in a
  private chat with them and a personal or global agent in a shared room get
  no personal page content, tabs, screenshots or downloads.
- A session, tab handle or saved tab from another team answers as a missing
  one through the real API routes; a revoked grant is refused with its own
  message and no fallback.
- After reading only the owner's private messages a shared agent may use the
  personal session; after reading someone else's it is refused; the team
  session keeps today's block.
- A sign-in resumes the waiting run, and a sibling agent then opens the site
  signed in.
- Focused tests on a dedicated migrated database, headless desktop and phone
  Playwright flows for the Access tab, Browser rail and sign-in card, and the
  live provider proof rerun after step 3. Mocks are not provider evidence.

Implementation updates the disclosure, personal-assistant tools and agent
voice standards and the AGENTS/CLAUDE signposts for any changed tool surface.
