# Hiring agents and the Head of HR

Agents are colleagues, so a person **hires** one. The built-in Agent Designer
becomes the **Head of HR**: it takes a brief like a recruiter, then finds a
ready-made agent in the Agent Store or designs a new one, and onboards it.

This document is the contract for the change. Where it and a brief disagree,
this document wins; where it and the code disagree, the code wins and the
difference is reported.

## Scope

In scope:

1. Rename the Agent Designer (and its "Design Assistant" face) to Head of HR
   in everything a person or a model reads.
2. Hiring wording on the Agents page, the new-agent flow and the Agent Store,
   with a **Hire me** action and the choice **Just me** or **The whole team**.
3. Head of HR instructions rewritten around the hiring process (done in
   `packages/team-admin/src/agent-designer-prompt.ts`).
4. A `hire-an-agent` platform skill with one page per role family (done in
   `docs/platform-skills/hire-an-agent/`).
5. Agent tools so the Head of HR can search the Agent Store and hire from it
   in conversation.

Out of scope: removing global agents or turning built-ins into store listings;
updating a hired agent when its listing changes; zip import and export of
skill bundles; mobile native strings; the pictures inside website guides.

Unchanged on purpose: the slug `agent-designer`, every identifier, route,
table and file name containing "designer" or "agent-store", the names
Dashboard Designer, Wireframe Designer, workflow designer and newsletter
designer, and "publish" for putting an agent up for hire.

## Vocabulary

| Was | Is |
| --- | --- |
| Agent Designer, Design Assistant, "the Designer" (this agent) | Head of HR |
| its role line "Agent designer" | Hires and sets up agents |
| Agent Store (the page and every mention a person reads) | Agents for hire |
| Publish to the Agent Store | Publish for hire |
| New agent, Create agent (header and menu actions) | Hire an agent |
| Add, Add to my team (the button on an individual agent: store card, listing page, proposal card) | Hire me |
| Add another copy | Hire me again |
| Create agent, Add agent (the button a person confirms with: the hire page and the hire dialog) | Hire |
| added, installed (a store agent in a team) | hired |
| Private / Shared, as a choice while hiring | Just me / The whole team |
| In this team | Works here |

The state pills on agent rows keep **Private** and **Shared**: they describe
an existing agent to whoever is looking. A person is never "fired"; removing an
agent stays **Delete**.

The name is a job title, so it is translated, the same way in the admin and on
the website:

| Locale | Name |
| --- | --- |
| en-GB, en-US | Head of HR |
| cs | Vedoucí HR |
| de | HR-Leitung |
| fr | Responsable RH |
| it | Responsabile HR |
| es | Responsable de RR. HH. |

Other website languages use the ordinary local job title for the person who
leads HR, written the same way everywhere in that language. No language keeps
"Agent Designer" or a translation of it.

## Admin copy (en-GB)

Keys not listed keep their text unless they name the agent, in which case only
the name changes. Dead keys that no code reads are deleted in every locale
instead of being translated (`agents:designer.openAssistant`,
`designer.mode.createTitle`, `designer.createTitle`, `designer.createAgent`,
`agents:list.scope.*`, `agentSetup:newAgent.assistant*`, `newAgent.simple*`,
`agentSetup:simple.*`, `agentSetup:mode.*`) once a search confirms no dynamic
use.

| Key | English |
| --- | --- |
| `agents:list.newAgent` | Hire an agent |
| `agents:list.tabs.mine.description` | Your Personal Assistant and the agents that work just for you. |
| `agents:list.tabs.mine.empty` | No agents of your own yet. Hire one to work just for you. |
| `agents:list.tabs.shared.description` | Agents that work for the whole team, in shared channels. |
| `agents:list.tabs.shared.empty` | Nobody works for the whole team yet. Hire an agent to put one to work in your channels. |
| `agents:identity.blueprints.agentDesigner`, `designer.chat.name`, `designer.assistant` | Head of HR |
| `agents:identity.roles.agentDesigner` | Hires and sets up agents |
| `agents:designer.chatFailed` | The Head of HR could not respond. Try again. |
| `agents:designer.chat.guidedIntro` | I'm the Head of HR, Nessie's built-in recruiter. Tell me what is taking your time, or the job you need done, and I'll find the right agent or set one up. |
| `agents:designer.chat.guidedDetails` | I'll name it and fill in the rest. Press Hire me when it looks right. |
| `agents:designer.chat.placeholder` | Describe the job… |
| `agents:designer.chat.pagePlaceholder` (new) | Ask about this agent… |
| `agents:hireFor.legend` (new) | Who will {{name}} work for? |
| `agents:hireFor.legendUnnamed` (new) | Who will it work for? |
| `agents:hireFor.me` (new) | Just me |
| `agents:hireFor.team` (new) | The whole team |
| `agents:hireFor.meHelp` (new) | Only you can see and message it. |
| `agents:hireFor.teamHelp` (new) | It can work in shared channels. People in those channels can find and message it. |
| `agents:hireFor.locked` (new) | This cannot be changed after hiring. |
| `agentSetup:newAgent.create` | Describe the job |
| `agentSetup:newAgent.createTitle` | Tell the Head of HR what you need and let them set the agent up |
| `agentSetup:draft.empty` | Tell the Head of HR about the job. Your new agent appears here. |
| `agentPage:create.newAgent` | Hire an agent |
| `agentPage:create.createAgent` | Hire me |
| `agentPage:create.creating` | Hiring… |
| `agentPage:assistant.newTitle` | Hire an agent |
| `agentPage:assistant.newDescription` | A new agent, not hired yet. Hire me saves it. |
| `agentStore:card.add` | Hire me |
| `agentStore:card.inThisTeam` | Works here |
| `agentStore:card.addedBy_one` / `_other` | Hired by {{count}} team / Hired by {{count}} teams |
| `agentStore:listing.addToTeam` | Hire me |
| `agentStore:listing.addAnother` | Hire another copy |
| `agentStore:listing.inTeamAs` | Works here as |
| `agentStore:listing.cannotCreate` | You cannot hire agents in this team. |
| `agentStore:listing.appConnectable` | Not connected here — you can connect it after hiring |
| `agentStore:listing.grantsHelp` | Granted by you or an owner after it is hired. |
| `agentStore:listing.modelHint` / `modelHintTier` | Published on {{model}}[ ({{tier}})]. You choose the model when you hire it. |
| `agentStore:listing.notGuarantee` | This is not a guarantee. Read its instructions before you hire it. |
| `agentStore:listing.manageWithdrawn` | Withdrawn. Nobody can hire it; agents already hired keep working. |
| `agentStore:listing.installCount_one` / `_other` | Hired by {{count}} team. / Hired by {{count}} teams. |
| `agentStore:listing.withdrawBody` | Nobody will be able to hire {{name}} any more. Agents already hired keep working. |
| `agentStore:install.title`, `install.titleNoTeam` | Hire {{name}} |
| `agentStore:install.intro` | {{name}} joins as a fresh copy. It starts with no history and can reach only what you give it. |
| `agentStore:install.stillNeeds` | After it is hired it will still need: {{list}}. |
| `agentStore:install.submit` / `submitting` | Hire me / Hiring… |
| `agentStore:install.error` | The agent could not be hired. |
| `agentStore:install.added` | {{name}} now works for {{team}}. |
| `agentStore:install.addedPrivate` (new) | {{name}} now works just for you. |
| `agentStore:store.builtInDescription` | Already on every team. Open one to see what it does. |
| `agentStore:store.askHr` (new) | Nobody here fits? Tell the Head of HR what you need. |
| `agentStore:store.askHrAction` (new) | Talk to the Head of HR |
| `agentStore:store.askHrEmpty` (new) | Tell the Head of HR what you need and they will set one up. |
| `agentStore:publish.audienceHeading` | Who can hire it |
| `agentStore:publish.fieldChangeNoteHelp` | People who hired an earlier version will read this. |
| `agentStore:finding.intent_installer_directed` | Text that speaks to whoever hires this agent, not to the agent. |
| `agentStore:errors.AGENT_STORE_INSTALL_REFUSED` | You cannot hire this agent here. |
| `shell:create.agentDescription` | Hire an agent for yourself or the team |
| `shell:adminNav.adminNavigation.agentsHome.storeDescription` | Browse and hire agents your team can use. |
| `channels:agentsPanel.create` | Hire an agent |
| `comms:agents.createAgent` | Hire one in Agents |
| `workflows:newAgent` | Hire an agent |
| `workflowTools:access.noAgents` | No agents yet — hire one to grant this tool. |

`agentStore:listing.cannotCreate` loses "An owner or admin can." because the
rule (`mayCreateAgentsInSelectedTeam`) has no role in it.

## Admin behaviour

- **One picker for who the agent works for.** `AgentVisibilityPicker` becomes
  the single "who will it work for" control (`hireFor.*` copy; values still
  `private` and `team`). It is used in three places and nowhere is the choice
  drawn a second way: the Agent Store hire dialog, the draft summary in
  Describe the job (which today only displays the value), and the Advanced
  form (replacing its "Shared with the team" switch), where it sits in the
  Identity group under the name. Default stays `team`. Below 64rem the draft
  panel shows only this picker, above the conversation, once there is a draft.
- **New-agent flow** (`/admin/agents/new`): page title "Hire an agent", modes
  **Describe the job** and **Advanced**, primary action **Hire me**. Nothing
  else about the flow changes.
- **Agent Store**: card and listing actions read **Hire me**; the dialog title
  is "Hire {{name}}"; the success toast depends on the choice.
- **Doorway to the Head of HR from the store**: under the Browse shelves and
  in the no-results state, one line "Nobody here fits? Tell the Head of HR
  what you need." with the action "Talk to the Head of HR", which opens
  `/admin/agents/new` in Describe the job with `returnTo` the store.
- **One name on one screen.** The help-rail tab on an agent's page, its
  header and every card title say Head of HR.
- `docs/navigation/overview.md` names the header action; it is updated.

## Server

- **Identity** (done): `AGENT_DESIGNER_BLUEPRINT` name `Head of HR`, role
  `hiring and agent setup`, a hiring `handoffSummary`. Bootstrap rewrites each
  organisation's row and each person's home label from the blueprint the next
  time it runs for them. No migration.
- **Existing rows at deploy.** If a run in an existing home conversation can
  start without bootstrap re-applying the blueprint, the deploy-time
  reconciliation step re-applies every global agent blueprint to its existing
  rows and corrects the labels of their home conversations, for every
  organisation, idempotently. This covers every future blueprint change, not
  this rename alone.
- **Hard-coded mentions.** Every prompt, tool description, refusal and message
  that names the agent says Head of HR. Sentences otherwise stay as they are.
  Comments and identifiers are left alone.
- **Card wording** (done): the proposal card's fields are "Lives in" and
  "Works for"; its submitting action is Hire me, or Hire the team for several
  agents.

### Agent Store tools

Three builtins in category `agents`. Each calls the function the store's own
route calls and mirrors that route's authorisation exactly, as
`docs/standards/personal-assistant-tools.md` requires. All three are
`personalAssistantOnly`, so the Personal Assistant holds them and the Head of
HR receives them through its derived identity-delegated set, on its own home
conversation, on a live person's turn.

| Tool | Does | Calls |
| --- | --- | --- |
| `agent_store_search` | Lists store agents the person may see, by free-text query and optional category, bounded and paged. Returns for each: slug, name, role, summary, category, audience, trust, whether it already works in this team, and its store link. | `listAgentListings` / `searchAgentListings` |
| `agent_store_read` | Reads one store agent by slug: description, version, what it comes with (items by kind, with titles), and its hire plan: recommended model, tools offered, apps with their connected state, what it will still need, schedules. Says whether the person may hire it and why not. Optionally returns one item's text, bounded. | `getAgentListing`, `listListingItems`, `readListingItemText`, `buildInstallPlan` |
| `agent_store_hire` | Hires a store agent for the person. Input: `slug`, `worksFor` (`me` or `team`), optional `name`, model choice, `include`, `tools`, `apps`; anything omitted takes the same default the hire dialog shows. Returns the new agent's link and name, what it still needs, and how many schedules arrived switched off. | `installAgentListing`, then the same post-install step the route runs |

- The route's post-install step (`seedAgentStoreMemories`) moves into one
  function that the route and the tool both call.
- `worksFor: me` is `visibility: private`; `team` is `visibility: team`.
- A query is matched by the store's existing search. The tool result says that
  an empty result for one phrase is not proof that nothing fits.
- If hiring with schedules needs a signed-in session the run cannot supply in
  the way `agent_trigger_create` already does, the tool hires without
  schedules and says so in its result.
- The form chat (`api/src/services/designer.ts`) gains read-only
  `agent_store_search` with the session's own entitlements. It cannot hire:
  the persona tells it to link the store page, where the person presses Hire
  me.

### Works here

`listingsInstalledInTeam` counts every live copy in the team, including a
colleague's private one, while the listing page names only copies the reader
may see. Both use the reader's entitlement, so a card never says "Works here"
for an agent the listing page cannot name.

## Hiring skill

`docs/platform-skills/hire-an-agent/` is one bundle: `SKILL.md` holds the
method and an index, and each role page under `references/` is read only when
it fits. It is registered in `scripts/generate-platform-skills.mjs`;
`api/src/services/platform-skill-seed-data.ts` is regenerated from it. It
seeds as a draft. A platform superuser runs Check content and publishes it
under Admin → Advanced → Skills; until then the Head of HR works from its
instructions alone.

## Website

- Every guide and Solutions string names the Head of HR, in all 41 languages.
- App labels quoted in guides match the new admin labels exactly.
- The Agents guide's "Create an agent with the Agent Designer" becomes "Hire
  an agent with the Head of HR" (anchor `#create` unchanged), and gains a
  section **Hire an agent from the Agent Store** (anchor `#hire-from-store`):
  how to get there (Admin → Agents → Agent Store), open an agent, press Hire
  me, choose Just me or The whole team, choose the model, and what the agent
  still needs afterwards; plus one sentence that the Head of HR can search the
  store and hire in conversation.

## Tranches

Each tranche works in its own worktree and branch, commits only its own
paths, pushes, and reports its branch and commits. Nobody opens a pull
request; the orchestrator integrates.

| Tranche | Owns |
| --- | --- |
| Server tools (Opus) | new store tool files and their registration, `packages/team-admin/src/agent-store/**`, `api/src/routes/agent-store.ts`, `api/src/services/agent-store-seeding.ts`, `api/src/services/designer*.ts`, the reconciliation step, `api/src/services/platform-skill-seed-data.ts`, `docs/standards/agent-store.md`, tests for all of these |
| Server wording (Sonnet) | the hard-coded mentions in `packages/team-admin/src`, `packages/runtime/src`, `packages/schemas/src`, `worker/src` outside the files above; the tests that assert the old name or the reworded card and catalogue text; current docs under `docs/` except `docs/standards/agent-store.md`, `docs/navigation/` and this plan; `AGENTS.md`, `README.md` |
| Admin (Opus) | `admin/**`, `docs/navigation/overview.md` |
| Website English (Sonnet) | `web/src/i18n/locales/en-gb/**`, `en-us/**`, `web/src/pages/**` |
| Website languages (Sonnet, after English lands) | the other 39 `web/src/i18n/locales/<code>/**`, split by language |

## Verification

Heavy work runs on Maxis, never on the Mac or Minis. Each tranche runs the
focused gates for the packages it changed (see
`docs/testing/focused-gates.md`) and `pnpm lint:translations` where it touched
copy. The admin tranche walks the Agents page, the hire flow in both modes and
the Agent Store in a browser at 1280 and 390 px and keeps matching before and
after pictures for the pull request. The server tranche proves one new test
fails without its fix.

## As built

Differences from the contract above that were decided during the work:

- **Who says what (owner's ruling, 16 November).** "Hire me" belongs to an
  individual agent: the store card, the listing page and the Head of HR's
  proposal card. A button the person confirms with says "Hire": the hire page
  and the hire dialog. The store is "Agents for hire" wherever a person or a
  model reads its name. The copy table above predates this ruling where it
  says "Hire me" for `agentPage:create.createAgent` and
  `agentStore:install.submit`, and where it keeps "Agent Store".

- **Who reaches a team agent.** The first wording said everyone in the team can
  message an agent hired for the whole team. An ordinary member reaches a team
  agent only through a channel it is in
  (`packages/db/src/agent-visibility.ts`), so the picker, the Head of HR
  instructions and the hiring guide say that instead.
- **Keys.** `agentSetup:draft.shared` and `draft.private` are deleted, because
  the picker replaces the line they drew. `agents:hireFor.teamHelpUnnamed` and
  `agentStore:install.addedNoTeam` cover a session with no team name.
- **Schedules on a conversational hire.** `agent_store_hire` takes the live
  requester's identity as `agent_trigger_create` does; without one it hires
  without schedules and says so.
- **Hired documents carry no run basis.** The hire writes a listing's published
  text into the new agent's home with an empty disclosure basis, as the
  install route does; otherwise a team agent's own instructions would be
  readable only by whoever hired it.
- **Existing rows.** A run in an existing home conversation can start on a
  stale row, so the deploy-time reconciliation re-applies every global agent
  blueprint.
- **A second skill bundle.** `sales-director` landed on `main` during this
  work; the sales role page points to it and still stands alone when it is
  unpublished.

### Naive-user review

An Opus reviewer read the screens as a first-time user. Adopted: the Head of
HR introduces itself; the choice of who it works for sits beside the name in
Advanced and its "cannot be changed" note is body text; the hire dialog says
"a fresh copy"; an empty store points to the Head of HR in words that fit;
"Talk to" replaces "Brief"; the help rail on an existing agent asks about that
agent; the empty Mine tab and empty draft panel were reworded.

The reviewer's point that "Hire me" on the hire page reads as hiring the Head
of HR was settled by the owner's ruling above.

Not adopted:

- The bare level name in the draft panel, the "Shared" pill on built-in rows
  and the wording at the end of the hire dialog predate this change.

