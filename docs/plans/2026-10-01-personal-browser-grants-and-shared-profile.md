# Team, personal and private browser sessions

Date: 2026-10-01, rewritten 2026-10-02. Status: steps 1–6 built (see
their "As built" notes).

Everything below sits inside one team: the selected team is the data boundary
([team model](../standards/team-model.md#the-team-is-the-data-boundary)), and
for an agent run it is the owning team of the run's channel. Browser routes
enforce it through the shared access predicates, as every area must.

## Requested outcome

An agent given the browser can use it without being the Personal Assistant,
keep its own tabs, and use logins someone already made, without signing in
again for each agent. One grant is enough: no repeated prompts for the same
permission, and an unloaded tool is never mistaken for a missing login. A
person can also use the browser directly, with no agent involved, mainly to
sign in to sites so their agents find the logins there later.

## The model

Three kinds of browser session, all inside one team:

- **Team session.** One per team; its logins are shared team-wide and every
  agent in the team can use it.
- **Personal session.** One per person per team; usable only by that
  person's personal (private) agents and by global agents (Personal
  Assistant, Agent Designer, dashboard designer, …), and only in that
  person's private conversation.
- **Private session.** No logins, discarded after use, like a private
  window: the safe way to open an untrusted site, available to every agent,
  team agents included. Personal means your saved logins; private means
  none.

| Agent | Team | Personal | Private |
| --- | --- | --- | --- |
| Team agent, anywhere, including a private chat with a person | yes | never | yes |
| A person's personal agent, or a global agent, in that person's private conversation | yes | that person's | yes |
| A personal or global agent in a shared room | yes | no | yes |

- Open takes `session: personal | team | private`. The default is personal
  in a private conversation, team elsewhere.
- **A person uses the browser directly** from their conversation with
  themselves: on their personal session, the team session or a private
  session, with no agent involved. Their direct use has its own tabs,
  exactly as an agent's does.
- Each agent, and a person's direct use, has its own tabs in the session it
  uses, keeps them open, comes back to them and switches between them. Tabs
  belong to their owner *within one session*, never to an agent alone: a
  global agent is one row per organisation, so agent-keyed tabs would follow
  it across teams. Everyone in a session shares its login state (signing out
  of a site signs out every agent in that session), never each other's tabs.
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

Read from the source on `main` before step 1, not from a live account or
conversation; step 1's "As built" note says what changed.

| Fact | Evidence |
| --- | --- |
| Connecting a browser account grants no agent anything. | The six verbs (Open, Observe, Act, Close, Download, Request sign-in) in `packages/runtime/src/builtin-browser-tools.ts` each set `requiresExplicitGrant`. Keep that boundary. |
| Every login store belongs to one agent; nothing is shared between agents and there is no team session. | `AgentBrowser` in `api/prisma/schema.prisma` is keyed by organisation, agent, connection and person (`principalUserId`), with no team. Its partial uniques are `agent_browsers_active_shared_key` and `agent_browsers_active_principal_key`. |
| Whose store an agent opens depends on the agent kind. | `principalForBrowser` in `packages/browser-cloud/src/agent-browser.ts`: a global (system-managed) agent gets the requesting person's store, a private agent its owner's, a team agent one store of its own with no person. `ensureAgentBrowser` receives the run's `teamId` but uses it only to choose the connection. |
| Team logins do not exist, on purpose. | In `agent-browser-access.ts`, `recordAgentBrowserLogin` refuses a human sign-in into a store with no person, and a person-less store that already holds one is `legacy_team_human` and refused sensitive use. The rule followed one person's Gmail reaching every colleague's assistant (schema comment on `principalUserId`). `userMayClaimCloudBrowserSessionControl` (`session-control.ts`) lets a person drive a browser only in their one-person private home. |
| Shared browser state never lives on a person's account. | `resolveDurableBrowserConnection` (`agent-browser.ts`) never creates shared state on an individual's connection; a store stays pinned to the connection whose account holds its context (`AgentBrowser.connectionId`). |
| The database allows one live session per run and per store. | `cloud_browser_sessions_live_run_key` and `cloud_browser_sessions_live_agent_browser_key` (migration `20260909110000_browser_unknown_session_guard`). Open's description says the agent's own browser "can only be open in one run at a time". |
| Open defaults to a browser with no saved logins. | Open's `mode` defaults to `ephemeral`; `worker/src/run/browser-cloud/browser-tools.ts` uses the saved store only for `mode === 'mine'`. |
| Private conversation content blocks the browser for every agent but the Personal Assistant. | `worker/src/run/execute/private-conversation-write-gate.ts` closes `browser_open` and `browser_act` once a run has consumed private conversation sources and `agentKind === 'shared'`. `AgentKind` is only `shared` or `personal_assistant`, so the Agent Designer and other global agents are blocked too. `tool-authorization.ts` applies it before any browser code runs. |
| The CDP client drives one selected page per connection. | `attachToPage` in `packages/browser-cloud/src/cdp-client.ts` sets a default page session; `worker/src/run/browser-cloud/session-pool.ts` caches one connection per session row. The target-scoped pieces exist with no production caller yet: `attachToTarget`, `targets()` with `openerId`, `onTargetEvent`, and `createBrowserPageClient` in `target-page.ts`. |
| Saved tabs and human tab switching exist, per store. | `agent-browser-tabs.ts` saves and restores up to twelve tabs (`AGENT_BROWSER_TAB_LIMIT`) as `AgentBrowserTab` rows on the store; `snapshotBrowserTabs` enumerates and screenshots every page in the browser. `api/src/routes/browser-cloud-canvas.ts` lists targets and `browser-cloud-live-session.ts` (`switch_tab`) switches them for the human viewer. |
| A person already has a conversation with themselves, one per team. | Direct messages lists the viewer's own row directly below the Personal Assistant, marked "you", even before its first message (`resolvePeopleWithConversations` in `admin/src/layouts/admin-shell/sidebar-dm-lists.ts`, `channels-menu/rows.tsx`). Selecting it calls `POST /api/dm/:userId` with the viewer's own id, and `findOrCreateDmChannel` (`api/src/services/channel-dms.ts`) creates a one-member DM keyed by organisation, team and user. `POST /api/channels/conversations` with only the viewer's id does the same. The New message page (`ChannelConversationComposePage.tsx`) leaves the viewer out of its recipients, so the sidebar row is its only doorway. |
| The tool rail appears only in agent conversations. | `chat-tools.ts` in `admin/src/components/features/channels/tool-rail/` offers Conversations when the room has an agent and Browser only when it has exactly one agent with `browserEnabled`; `ChatToolDock.tsx` draws `ChatToolRail` beside the conversation. |
| Stopped browsers already show their last screenshots, and a start page exists. | `AgentBrowserTab` keeps a screenshot and `capturedAt` per saved tab, captured after navigation, on `browser_close`, at run end (`captureTabsForRun`) and when a person-resumed browser is released (`session-release.ts`). `BrowserLastState.tsx` shows them with an Open button while nothing runs, and only text for a browser that never ran. A browser with no saved tabs opens on `DEFAULT_BROWSER_HOMEPAGE` (`https://www.google.com`, `packages/schemas/src/browser-preferences.ts`) or the `browser.homepage` setting (`resume.ts`). |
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
  team session it applies to every agent alike: the Personal Assistant's
  exemption does not carry over.
- **Existing surfaces.** The Access tab grants the browser
  (`AgentAccessTab.tsx`); the tool rail's Browser button (`ChatToolRail.tsx`),
  canvas and tab strip show the agent's tabs, or the person's own in their
  conversation with themselves; the sign-in card hands a site to a person.
  No new settings page or browser entry point; labels change in all seven
  locales.

## Build order

Each step is one PR and leaves a person with something they can reach.

1. **One team session per team.** *Gain:* every agent in a team opens the
   same team browser; a site signed into once is signed in for all of them.
   A shared team login is a new grant, not a storage change: it enters the
   team session only when the person signing in confirms that it will be
   usable by every agent in the team, and the login records who confirmed
   it. Team membership alone is not that consent. This step stores the rule;
   the confirmation itself is shown by the first doorway through which a
   person signs in on the team session — direct access in step 3. The signer
   and an organisation owner or admin can remove it; today that is a reset
   of the whole team session (`resetAgentBrowser`), since per-site removal
   does not exist. One agent uses the session at a time at first; a second
   gets the existing `SESSION_ALREADY_OPEN` result. Saved tabs and their
   screenshots (`AgentBrowserTab`) are keyed by owner and session from the
   start, so no agent sees tabs another left in the team session.
   *Files:* `api/prisma/schema.prisma` and a migration (`AgentBrowser` gains
   `teamId` and a session kind, `team` or `personal`; a team session names no
   agent and no person), `agent-browser.ts` (resolve it from the run's team),
   `agent-browser-access.ts` (`recordAgentBrowserLogin` accepts a confirmed
   team login instead of refusing), `session-control.ts`, `browser-tools.ts`,
   `agent-browser-tabs.ts`, and the resting face in
   `admin/src/components/features/browser-cloud/`.

   **No empty rectangle.** Whenever the live browser is not running, the
   agent conversation's Browser column and the canvas show the last
   screenshot of the viewer's own tabs in that session with a play button
   over it; play starts or resumes the live browser there. This reuses the
   screenshots `AgentBrowserTab` keeps and the last-state face
   (`BrowserLastState.tsx`), adds a capture before every stop Nessie makes
   (idle shutdown, explicit close, run end) and puts the picture where the
   face now has text. A session's first live browser opens on the start page
   (`DEFAULT_BROWSER_HOMEPAGE`, `https://www.google.com`), as `resume.ts`
   already does for a browser with no saved tabs. A session that has never
   run shows a static image of that start page under the play button: a
   screenshot of `https://www.google.com` at the browser surface's
   proportions, taken once from the running app or a headless capture and
   committed as `admin/src/components/features/browser-cloud/start-page-google.png`
   in this step. Nothing captures or stores it at runtime. It is shown only
   while the configured start page is `https://www.google.com`; otherwise
   the play button stands on a plain surface. Once a session has run, its
   own last screenshot is used.

   **As built.** Migration `20261002120000_team_browser_sessions` drops the
   old stores and gives `AgentBrowser` `team_id` and `kind` (a CHECK keeps a
   team session agent- and person-less), keys `AgentBrowserTab` by
   `owner_agent_id`, adds `AgentBrowserLogin.team_share_confirmed_at`, and
   records the team on a `BrowserCookieImport` offer. The team is resolved
   in one place, `browserTeamForChannel`
   (`packages/browser-cloud/src/session-team.ts`): the channel's
   `project.teamId`, else the selected team (`tenant.teamId` of the run or
   the request); the API answers a thread of another team as missing
   (`browserTeamForThread`). An ordinary team agent opens the team session;
   private and system-managed agents keep a personal store, now inside the
   team, until step 2. `recordAgentBrowserLogin` takes a team login only with
   the signer's confirmation and team membership, and a team session holding
   an unconfirmed login stays quarantined. **No doorway signs a person in on
   the team session yet:** human control remains private-home only, and the
   only sign-in card is the temporary personal grant, which saves into no
   store, so the confirmation itself appears with the first doorway that can
   save a login into a session (step 3). Team-session reset is open to an
   organisation owner or admin and the signers. Every stop that did not
   capture over a run's own socket captures in `releaseCloudBrowserSession`;
   the face is `browserRestingSurface` in `BrowserLastState.tsx`.
2. **One personal session per person per team, the private session, and the
   `session` choice.** *Gain:* a person's Personal Assistant, global agents
   and personal agents, working in that person's private conversation in
   this team, share that person's logins. A personal agent in a shared room
   gets only the team session, so someone else's message there cannot steer
   its owner's logins; the private home is checked for the session's team
   too (`isPrivateBrowserHome` keys are organisation-wide today). Open takes
   `session: personal | team | private` in place of `mode` (`private`
   replaces today's `ephemeral`); a run may hold one live browser in each
   kind of session. The private-conversation block lifts on the personal
   session as above. One switch on the Access tab grants every browser verb.
   Personal observations keep the person's user disclosure scope. *Files:*
   the schema (a personal session is team plus person), `agent-browser.ts`
   (`principalForBrowser` becomes the table above),
   `builtin-browser-tools.ts`, `private-conversation-write-gate.ts`,
   `tool-authorization.ts`, `browser-tool-access.ts`, `AgentAccessTab.tsx`,
   `MyBrowserLoginsPanel.tsx`.

   **As built.** Migration `20261002160000_personal_browser_sessions` drops
   the agent-keyed personal stores and `agent_browsers.agent_id`: a personal
   session is team plus person, one active per team, connection and person.
   Every live browser records its `session_kind`, and a run holds at most one
   of each (`cloud_browser_sessions_live_run_kind_key`). The table is one
   function, `chooseBrowserSession` (`packages/browser-cloud/src/session-choice.ts`),
   for the worker's `browser_open` and the API's Browser column alike: the
   person's personal session needs that agent's canonical private home with
   that person (`isPrivateBrowserHome`) and the person's membership of the
   session's team; the team comes from `browserTeamForChannel` as in step 1.
   Open takes `session`; the other verbs take it only to say which browser
   when more than one is open, and `browser_close` without it closes all.
   The private-conversation gate judges a browser write by its target session
   (`browserWriteTarget`). One grant: every browser verb reads the
   `browser_open` allow (`explicitGrantKey`), so the Access tab draws one
   Browser switch and the API marks the others `grantedBy`. The Browser card
   names the reader's personal session; Your sign-ins lists logins by session
   in the selected team. With stores no longer per agent, the channel-bind
   guard (`AGENT_BROWSER_LOGINS_PRESENT`) has nothing to confront and is gone.
3. **Direct access from a person's conversation with themselves.** *Gain:* a
   person opens the browser with no agent involved: they sign in to sites on
   their personal session or the team session so their agents find the
   logins later, or open a private session for an untrusted site. *Home and
   doorway:* the conversation is the existing row under Direct messages,
   directly below the Personal Assistant and marked "you", one per person
   per team. Beside it stands the same tool rail an agent conversation shows
   (`ChatToolRail`, offered by `chat-tools.ts`); this conversation is the one
   case where that rail is shown for a person rather than an agent, with
   only its Browser button. Pressing it opens the Browser column, where the
   person picks personal, team or private and gets the same screenshot and
   play button as step 1. Signing in on the team session here shows the
   "shared with the whole team" confirmation. The person's direct use has
   its own tabs in the session, and the API admits it on the person's own
   rights: their personal session, the team session of their team, a private
   session. Until step 4 the person and agents take turns on a session's one
   live browser; from step 4 they work side by side without touching each
   other's tabs or runs. This step takes over the "save a login into a
   session" half of the last step, since logins now get into a session here.
   *Files:* `chat-tools.ts`, `ChatToolDock.tsx`, `AgentBrowserPanel.tsx` and
   `BrowserLastState.tsx` (a panel for a session and its viewer rather than
   for an agent), `resume.ts` (open a session's live browser for a person
   with no run, as a person-resumed browser already does),
   `agent-browser-tabs.ts` (a tab's owner is an agent or a person), the
   canvas and live-session routes.

   **As built.** Migration `20261002210000_browser_direct_access` lets a live
   browser have no agent (a CHECK then requires no run and a requesting
   person) and keys a saved tab by an agent or a person (`TabOwner`; a CHECK
   requires exactly one). The home is the direct message
   `findOrCreateDmChannel` makes with the person at both ends.
   `selfConversationTeam` (`self-conversation.ts`) recognises it by its
   participants — no system home, one member who is the person, no agent
   bound — and no group that has shrunk to them, which only the channel
   model's group marker shows (`isGroupDmKey`, shared with team-admin's
   `isGroupDm`); it takes its team from `browserTeamForChannel`,
   so the team is still resolved in one place; the API also requires
   `browserTeamForThread`'s answer and the session's store to be the
   request's team. `GET /api/threads/:threadId/browser/direct`
   and its `resume` and `reset` admit the person on their own rights and team
   membership; another person, another team or any other conversation answers
   as a missing thread, and a person has one direct browser open at a time.
   `resumeAgentBrowser` with no agent opens it; its tabs are the person's, a
   stop captures them as theirs, and no run adopts it. Nessie cannot see a
   sign-in happen, so the login is recorded when the person takes the
   controls (`claimSessionControl`): on the team session the claim carries
   `sharedWithTeamConfirmed` to `recordAgentBrowserLogin`, a claim without it
   answers 409 `CLOUD_BROWSER_TEAM_SHARE_UNCONFIRMED`, and the Browser column
   asks before it claims. The question names who can remove the login — the
   signer or an organisation owner or admin, with Sign out & reset in that
   column. In the admin, `isSelfConversation` gives the rail its Browser alone;
   `ChatToolDock`, `AgentScreenPanel`, `BrowserLastState` and
   `AgentScreenViewer` take no agent and add the session picker
   (`DirectBrowserSession.tsx`), and New message offers the reader, marked as
   themselves. Taking turns is the existing rule: while the person's browser
   is open on a session, an agent's `browser_open` there is told it is in use,
   and the person's open is refused while an agent has it.
4. **Several at once, each in its own tabs.** *Gain:* two agents, or an
   agent and a person's direct use, work in one session at the same time
   instead of taking turns. The live provider cases it waited on have run
   ([provider proof](../testing/personal-browser-provider-proof.md)). What
   the code held before it, found on 2026-10-02:
   - The live row is the unit of everything that costs money or decides
     privacy. One live row per store
     (`cloud_browser_sessions_live_agent_browser_key`, including `releasing`
     and `unknown`) is the claim that keeps an uncertain provider stop from
     racing a reopen or reset. Release, the reaper and the end of a run work
     row by row (`releaseSessionsForRun`). The capacity check counts rows, the
     Accounts usage minutes add up rows, and `authenticated`, the disclosure
     basis, is set on the one row whose control was claimed.
   - Every connection drives the first page. The pool and the canvas both
     attach to it, and `restoreBrowserTabs` navigates it, so a joiner would
     take over somebody else's tab. `snapshotBrowserTabs` captures every page.
   - Sharing means several connections. Runs land on different workers and
     the person's canvas runs in the API, so one pooled connection per live
     browser cannot hold across processes. Run sessions are created without
     `keepAlive`, and Browserbase stops a session the moment its last
     connection drops (measured). What happens to a joiner when the opener's
     run ends depends on that.
   - Proven live (2026-10-01): one connection, several attached tabs, one
     cookie jar, target-scoped commands, a `window.open` popup's opener.

   *Live answers (2026-10-02, recorded in the provider proof):* two
   connections from separate processes drove their own tabs of one session
   at once, but every connection sees every page. A `keepAlive=false` session
   ended when its opener's connection closed, although another stayed.
   `keepAlive` is accepted and outlives its connections. A background tab
   paints, takes screenshots and accepts input. A `rel=noopener` popup
   reports its opener. So the build below is viable, with two conditions:
   every saved-login session is created with `keepAlive`, ending only through
   Nessie's own release and reaper, and tab lists are filtered by owner.

   *Recommended build:* a browser record and an owner
   table. The browser record (the provider session) keeps the per-store
   claim, release, reaper, capacity, billing, the sign-in flag and the
   connect capability, so money and disclosure stay counted once per
   browser. Each owner (a run's agent, or a person's direct use) keeps its
   thread, owned tabs, control lease and "has visited a signed-in site";
   every connection attaches to its owner's own tab through
   `createBrowserPageClient`, a popup joins its opener's owner, and the
   browser ends when its last owner leaves. *Files:* the schema,
   `session-admission.ts`, `session-release.ts`, `session-pool.ts`,
   `agent-browser-tabs.ts`, `session-control.ts`, `connection-management.ts`,
   the canvas, viewer and live-session routes.

   **As built.** Migration `20261004090000_browser_shared_live_session` adds
   `cloud_browsers`, the browser record: connection, store, provider session
   and status, the sign-in flag (`authenticated`), the sealed connect
   capability, viewport and deadline. One live browser per store is
   `cloud_browsers_live_agent_browser_key`, `releasing` and `unknown`
   included. `cloud_browser_sessions` is now one owner's use of a browser
   (`browserId`): its run, agent or person, thread, tab map and selection,
   control lease, origin gate (whose `touchedAuthenticated` is "has visited
   a signed-in site") and its own deadline. An agent, or a person's direct
   use, is in a browser once (`cloud_browser_sessions_live_browser_agent_key`,
   `…_person_key`); a run still holds one of each kind.
   `openCloudBrowserSession` joins the store's running browser in the same
   admission transaction as the old claim, under the browser row's lock that
   the last owner's release also takes; a browser that is starting or
   stopping answers `SESSION_ALREADY_OPEN`. Every saved-login browser is
   created with `keepAlive`. Capacity and usage minutes count browsers;
   reset and disconnect wait for live browsers. `releaseCloudBrowserSession`
   captures and closes the leaving owner's tabs and stops the browser only
   when it was the last; the reaper ends expired owners and stops expired or
   empty browsers (`releaseCloudBrowser`).

   Which pages are an owner's is Nessie's record (`tab-handles.ts`): each
   owner's map holds its targets, a target is in one map at most, a page
   whose opener is an owner's page joins that owner (`ownedPages`), and only
   the opener of a new browser takes the page it starts on (`claimUnheld`).
   `attachOwnedPage` attaches a connection to the owner's selected tab, its
   first, or a new one; the worker pool, the restore, the canvas and the
   one-shot live-session reads all go through it, and the verbs drive pages
   through `attachedPageChannel` (`createBrowserPageClient`). Listing,
   capture (`snapshotBrowserTabs` takes the owner's pages), selection, the
   person's tab strip (`selectOwnedTarget`) and closing reach only the
   owner's tabs. A control claim marks the browser, so every owner's next
   read carries the sign-in's disclosure. A person may resize a direct
   browser only while nobody else is in it.
5. **Tab tools.** *Gain:* an agent lists, opens, selects and closes its own
   tabs by opaque handle and finds them again on its next run; another
   owner's handle answers as a missing tab. *Files:*
   `builtin-browser-tools.ts`, `executor/packages/protocol/src/executor.ts`,
   `browser-actions.ts`, `browser-tools.ts`, `agent-browser-tabs.ts`.

   **As built.** One verb, `browser_tabs`, with `list`, `open` (a blank tab,
   selected, which `browser_act` then navigates), `select` and `close`. It
   covers the owner's own tabs in its own live browser, under the same
   session lock as every other verb. A handle is `tab_` plus eight random
   characters (`BrowserTabHandleSchema`) and never a CDP target. Migration
   `20261003090000_browser_tab_handles` gives each saved tab its handle and
   each live session a target → handle map and the selected tab.
   `tab-handles.ts` gives a popup or a page-opened tab a handle when it is
   first listed. Capture saves each tab under its handle, and opening or
   resuming the browser puts the handles back, so a tab comes back as itself.
   A reconnecting worker attaches to the selected tab, not the first. A
   handle not in this session's map — another owner's, a closed tab's, an
   invented one — answers as a missing tab. The last tab is never closed:
   `browser_close` ends the browser. A one-time private sign-in browser has
   no tab tools, and a standing ticket run is withheld them like the other
   browser verbs.
6. **An agent's sign-in card resumes its run.** *Gain:* when an agent needs a
   login mid-run, its card names the session the login belongs in, the
   person signs in there once, and the waiting run carries on; the session's
   other agents reuse the login. Saving the login is step 3's; this step is
   the card and the resume. The run-bound temporary access
   (`BrowserPersonalAccessGrant`, `personal-access-grant.ts`) has no
   remaining purpose and is removed. *Files:*
   `worker/src/run/browser-cloud/login-request.ts`,
   `api/src/services/browser-login-card-selection.ts`, `resume.ts`,
   `api/src/routes/browser-personal-access.ts`.

   **As built.** `browser_login_request` takes a service, a reason and an
   optional `session`, and names the session `browser_open` would choose
   there (`chooseRunBrowserSession`). A personal session is signed in only by
   its person, and the team session only by a team member. The card keeps
   `{ agentBrowserId, mode: 'session', service, session }`
   (`BrowserSignInCardRecordSchema`) and goes to the person who asked, and the
   run releases its browsers and parks. The card's **Open my browser** opens
   their conversation with themselves — the server finds or makes it — at
   its Browser tool with that session chosen (`?session=`). There they take
   the controls, which saves the login (step 3). **Done** — on the card, or
   Done in their browser, which also closes it and presses every open
   sign-in card naming that session (`findSignInCardsForSession`) — resumes
   the waiting run once, through the card's one-shot press, and only when
   they have signed in there since the card was posted — taking the controls
   or importing stamps the login's `lastSignedInAt` — and their direct
   browser is closed (`assertBrowserSignInDone`). The card has no expiry: the
   run waits for Done or for somebody to cancel it, which cancels the card.
   Migration `20261003120000_browser_sign_in_card` drops
   `BrowserPersonalAccessGrant`, with its routes, its origin checks in the
   verbs, its prompt block, its expiry sweep and its viewer controls, and
   cancels the temporary flow's open cards. The older hand-over card, which
   saved a team login with no confirmation, went with it, and so did its
   hand-back marker (`agent_browsers.handed_back_*`) and the run adoption it
   allowed. The selected-site Chrome import keeps its own one-off session. An
   outcome job's browser access wait names the session, and Resume counts a
   sign-in only on a session the waiting run could open: the team session or
   the person's own personal session, in the team its conversation resolves
   to (`browserAccessWaitMet`).

   **As built — secure entry (finance plan slice 2, wave 2.B).** For a
   password re-prompt, where handing over the whole browser is more than the
   moment needs, two more verbs follow the same one browser grant
   (`explicitGrantKey`) and the same session lock
   ([design](2026-10-05-finance-agent/handoff-and-secure-entry.md)).
   `browser_secret_request {nodeId, label, tab?, session?}` reads from the DOM
   agent — never the accessibility role — that the node is an
   `<input type="password">` in a same-origin frame of an `https:` page, needs
   a live requester (`run.interactive` and the turn's person), and refuses a
   throwaway browser, somebody else's personal browser, and the team browser
   anywhere but the requester's private home; it then posts the server-written
   "Password for `<host>`" card (`browser_field` destination, the requester
   alone, fifteen minutes) and parks the run without releasing the browser.
   `browser_secret_fill {fillId, nodeId, tab?, session?}` checks, in order,
   that the entry exists, is unexpired and unused and is this agent's and this
   store's; that the tab's top-level origin is the entry's; and that the node
   is a password input in a same-origin frame. A failed check enters nothing,
   counts against the entry and the third burns it; then one conditional
   UPDATE claims the entry for the session — committed before anything is
   typed — and the worker focuses the field, selects what it held and types
   the value with one `Input.insertText`. The result is "Entered into the
   password field on `<host>`." Both verbs are effectful builtins, so the
   tool-effect ledger claims them and a crash-resume never types twice; a
   standing ticket run is withheld them. What every verb returns is scrubbed of
   the session's entered values (`secure-entry-output.ts`), an observation
   withholds password inputs' values, a saved tab is scrubbed before it is
   kept, the origin gate persists origins only, and `browser_download` refuses
   on the document a value went into until the tab navigates. Migration
   `20261005173100_browser_secret_fills` adds the sealed entries; an owner's
   release and a browser's stop delete what was entered into them. Proven
   against a real Chrome and four canary pages by
   `worker/test/db/secure-entry-chrome.test.ts` and, through the real admin, by
   `pnpm --filter @nessie/admin test:e2e:secure-entry`, both on the test-only
   CDP provider (`localCdpProviderFromEnv`,
   `NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT`, local mode only).

## Existing data

This is a greenfield install with test teams only: existing agent login
stores are dropped and every session starts empty, with no migration, no
chooser and no recovery path.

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
  personal session; after reading someone else's it is refused; on the team
  session every agent, the Personal Assistant included, is blocked.
- From Direct messages a person opens their conversation with themselves,
  presses the tool rail's Browser, signs in on the team session after the
  shared-team confirmation, and an agent then opens the site signed in; the
  person's tabs never appear in the agent's column, capture or tab list, nor
  the agent's in theirs.
- No browser surface (an agent conversation's Browser column, the
  self-conversation's, the canvas) is ever an empty rectangle: a stopped
  browser shows its viewer's own last screenshot with play, and a never-run
  session shows the committed start-page image only while the start page is
  `https://www.google.com`, where its first live browser opens.
- An agent's sign-in card resumes the waiting run, and a sibling agent then
  opens the site signed in.
- Focused tests on a dedicated migrated database, headless desktop and phone
  Playwright flows for the Access tab, the tool rail in both conversations
  and the sign-in card, and the live provider proof rerun after step 4.
  Mocks are not provider evidence.

Implementation updates the disclosure, personal-assistant tools and agent
voice standards and the AGENTS/CLAUDE signposts for any changed tool surface.
