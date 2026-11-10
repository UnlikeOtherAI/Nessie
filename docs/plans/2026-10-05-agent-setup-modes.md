# Agent setup: Simple and Advanced

Ondrej, 2026-10-05: setting up an agent has two modes. **Simple** asks a few
plain questions — what is it for, how capable must it be, does it need the web
— and picks the model from the answers, saying what a given amount of credits
buys on each choice. **Advanced** is every option, as today. The models behind
the choices are set once for the whole installation, and an organisation or a
team may still set its own.

This document is the contract. Where it and a brief disagree, this wins; where
the code and this disagree, the code wins and the deviation is reported.

## Decisions

1. **A mode is a view of one form, never a fact about an agent.** Simple and
   Advanced edit the same `useAgentConfigForm` state and save through the same
   writers. Nothing records which mode made an agent, so no agent can be
   "stuck" in one, and switching never loses a word. An agent whose setup
   Simple cannot express (a model that is not a level, a person's own AI plan,
   a local model) is shown there as **Custom**, with the way to Advanced.
2. **Which mode opens is the person's.** `User.preferences.agentSetupMode`
   (`'simple' | 'advanced'`, absent reads as `simple`), written through the
   existing `PATCH /api/auth/me/preferences` the moment the switch changes.
   Account-level like `navigationStyle`
   ([scoped-settings.md](../standards/scoped-settings.md)): it is how a person
   works, with nothing above it to lock.
3. **The choices are the existing five levels.** Simple setup offers the
   `inference.modelTiers` ladder
   ([2026-09-28-simple-model-choices.md](2026-09-28-simple-model-choices.md)).
   No second vocabulary: Basic, Standard, Advanced, Expert, Premium, renamed by
   whoever sets them.
4. **The installation is the cascade's root.** The instance operator sets
   default levels for every organisation on **Advanced › Default model
   levels**. Resolution is installation → organisation → team, whole ladder,
   most specific wins, and the walk stops at the first level marked `locked`.
   A fresh organisation therefore has Simple setup working with no admin work.
5. **`enabled` keeps its one meaning.** It still decides only whether the
   *model picker* is restricted to the levels. Simple setup uses the ladder
   whenever one resolves, so the effective read gains `ladder` beside `tiers`
   rather than changing what `tiers` means.
6. **What credits buy is worked out from today's prices, never typed.**
   Ondrej, 2026-10-05: prices move all the time, so nobody maintains
   estimates. The server computes "10,000 credits ≈ 2,400 replies or 100
   longer tasks" when it is asked, from the price the model service (Ledger)
   publishes for the model in the same catalogue the picker reads. Every
   level gets one, whichever scope chose its model. The installation's setup
   holds only what no price list carries: the amount of credits to state it
   for, and how many credits a US dollar of model cost consumes here.
   This is a deliberate, narrow exception to "Nessie never converts tokens,
   provider cost or money into credits"
   ([customer-billing.md](../standards/customer-billing.md)): a rounded,
   labelled display estimate, never a charge, a limit, a balance or a
   statement line, and no price, rate or token count reaches a customer's
   browser. The conversion duplicates one commercial term UOA owns; a
   UOA-authored rate should replace the typed number when UOA offers one.
7. **"What it is" decides the rest, and the model decides that.** Simple's
   **Suggest a setup** hands the description to the Design Assistant, which
   fills the same form through its existing tools — name, role, instructions,
   the level, web on or off. Nothing matches words in the description
   (`AGENTS.md` → "Natural-language intent is model-judged").
8. **"The web" is the `web` tool category's ordinary builtins.** Today
   `web_search`, `web_fetch` and `http_fetch`: deny-mode keys, on unless the
   policy says `false`. Explicit-grant tools in or near the category (deep
   research, the cloud browser) are not part of the question; they stay on the
   Access tab.

## Contract

### Schemas — `@nessie/schemas` (built; do not re-shape)

`model-tiers.ts`:

```ts
export const ModelTierEstimateSchema = z.object({
  replies: z.number().int().positive().max(1_000_000_000).nullable(),
  tasks: z.number().int().positive().max(1_000_000_000).nullable(),
})
export const MODEL_TIER_REFERENCE_CREDITS_DEFAULT = 1000   // MIN 100, MAX 10_000_000
export const MODEL_TIER_REFERENCE_WORKLOADS = {
  reply: { inputTokens: 8_000, outputTokens: 600 },
  task: { inputTokens: 200_000, outputTokens: 10_000 },
}
// Pure; the one place the arithmetic lives. Two significant figures, rounded
// down; null without a conversion, with either rate unpublished, or at $0.
export const estimateModelTierYield: (input: {
  creditsPerUsd: number | null
  price: { inputPerMillion: number | null; outputPerMillion: number | null } | null
  referenceCredits: number
}) => ModelTierEstimate | null

export const EffectiveModelTierSchema = ModelTierSchema.extend({
  estimate: ModelTierEstimateSchema.nullable(),
})
export const EffectiveModelTiersSchema = z.object({
  enabled: z.boolean(),
  tiers: z.array(ModelTierSchema),                              // unchanged: empty when off
  ladder: z.array(EffectiveModelTierSchema).default([]),        // always resolved, by level
  referenceCredits: z.number().int().positive().nullable().default(null),
})

export const ModelTierSourceScopeSchema = z.enum(['installation', 'organization', 'team'])
// ModelTiersSettingsSchema: resolved.setAtScope / lockedAtScope are now a
// ModelTierSourceScope, and it gains
//   above: { value: ModelTiersValue | null, setAtScope: ModelTierSourceScope | null }
// — what this level would use with no row of its own.

export const InstallationModelTiersValueSchema = z.object({
  enabled: z.boolean(),
  tiers: z.array(ModelTierSchema).max(5),                 // no estimate is stored
  referenceCredits: z.number().int().min(100).max(10_000_000),
  creditsPerUsd: z.number().int().min(1).max(1_000_000).nullable(),  // null: no estimates
})
export const InstallationModelTiersSettingsSchema = z.object({
  value: InstallationModelTiersValueSchema.nullable(),
  locked: z.boolean(),
  preview: z.array(EffectiveModelTierSchema),             // saved tiers, estimated now
  choices: z.array(ModelTierChoiceSchema).nullable(),
  catalogueError: z.object({ code: z.string(), message: z.string() }).nullable(),
})
export const WriteInstallationModelTiersBodySchema = z.object({
  value: InstallationModelTiersValueSchema.nullable(),
  locked: z.boolean().optional(),
})
```

`identity.ts`: `UserPreferencesSchema.agentSetupMode: z.enum(['simple', 'advanced']).optional()`.

`ladder` and `above` default on parse, so an answer from a server that
predates them is still read (blue-green). Their inferred types are required:
every place the API or a fixture *builds* one must now supply them.

### Storage

A new instance-level table — `ScopedSetting` rows carry an organisation on
every row, which the installation has none of:

```prisma
/// One row per installation-wide setting. No tenant column: read by every
/// organisation's resolver, written only by the instance operator.
model InstallationSetting {
  key             String   @id
  value           Json?
  locked          Boolean  @default(false)
  updatedByUserId String   @map("updated_by_user_id") @db.Uuid
  createdAt       DateTime @default(now()) @map("created_at")
  updatedAt       DateTime @updatedAt @map("updated_at")
  @@map("installation_settings")
}
```

The one key is `MODEL_TIERS_SETTING_KEY` (`inference.modelTiers`), its value an
`InstallationModelTiersValue`. No generic installation-settings route is added.
No price and no estimate is ever stored, here or anywhere.

### Resolution — `packages/team-admin/src/model-tiers.ts`

- **Ladder in force** for a team: the team's row, else the organisation's,
  else the installation's — except that a locked level ends the walk: an
  installation lock makes the installation's value the answer for everybody;
  an organisation lock makes the organisation's *resolved* value the team's.
  A lower row left over from before a lock is ignored, not deleted.
- `EffectiveModelTiers.enabled` / `tiers`: as today, from the value in force
  (`tiers` empty unless `enabled`).
- `EffectiveModelTiers.ladder`: the value in force's tiers, sorted, whether or
  not `enabled`. Still **not** filtered by availability — the client
  intersects with its own filtered options, as the picker does.
- `ladder[n].estimate`: `estimateModelTierYield` over the installation's
  `creditsPerUsd` and `referenceCredits` and the model's price from
  `listLedgerModelServicePrices`
  (`packages/team-admin/src/ledger-agent-model-catalog.ts`) — the published
  US dollar token prices of the catalogue the picker already reads. Computed
  for every entry, whichever scope set the ladder. Null when the installation
  has no value or a null `creditsPerUsd`, when the model has no published
  price, and for every entry when the price list cannot be read: a failed
  price read never fails the levels read, it only leaves the estimates out.
  The price list may be held in process for up to 60 seconds and is never
  persisted. A pricing profile an organisation typed for its own telemetry
  is not consulted: the estimate is what the model service charges.
- `referenceCredits`: the installation's, when at least one `ladder` entry has
  a non-null estimate; else null.
- An installation value with no tiers is not a ladder — the walk goes on as
  if it had none, and `above.value` is null — but its two numbers still give
  an organisation's own levels their estimates.
- `ModelTiersSettings.above`: the walk's answer with this scope's own row left
  out. At a team under an organisation row it is the organisation's; at an
  organisation it is the installation's (`setAtScope: 'installation'`) or
  `{ value: null, setAtScope: null }`. An installation value is projected to a
  `ModelTiersValue` (estimates dropped) wherever it appears in
  `own`/`resolved`/`above`.

### Routes

| Route | Gate | Answer |
|---|---|---|
| `GET /api/inference/model-tiers?agentId=` | unchanged | `EffectiveModelTiers` with `ladder`, `referenceCredits` |
| `GET` / `PUT /api/inference/model-tiers/settings` | unchanged | `ModelTiersSettings` with `above`; `setAtScope` / `lockedAtScope` may be `installation` |
| `GET /api/inference/model-tiers/installation` | `User.superAdmin` | `InstallationModelTiersSettings` |
| `PUT /api/inference/model-tiers/installation` | `User.superAdmin` | the same, after the write |

Changes to the existing `PUT …/settings`:

- `scope: 'organization'` with `value: null` clears the organisation's row
  (it then uses the installation's). `locked` may still be sent with it: a
  lock may carry no value.
- Under an installation lock, an organisation **or** team write that carries a
  value is refused `409 SETTING_LOCKED_ABOVE`; clearing (`value: null`) passes
  — except a team's under an organisation lock, which stays refused as it
  always was.

`GET …/installation` answers `preview`: the saved tiers through the same
estimate as `ladder`, so the page shows what people are shown; empty with no
value. `PUT` answers the same, recomputed.

`PUT …/installation` refusals: `403` without `superAdmin`;
`MODEL_TIERS_DUPLICATE_LEVEL`, `MODEL_TIERS_DUPLICATE_MODEL`,
`MODEL_TIERS_EMPTY` as for a scope; `MODEL_TIER_MODEL_UNAVAILABLE` when a pair
is not a live Ledger pair (no organisation filter applies — an organisation
that switched the pair off is simply not offered that level), with the
unchanged-level pass; `503` with Ledger's code when the catalogue cannot be
read; the settings read still answers then, `choices: null`.
A write emits `inference.model_tiers.installation_updated` — `enabled`,
`tierCount`, `conversionSet`, `locked`; no model names, no figures.

`PATCH /api/auth/me/preferences` accepts `agentSetupMode`.

`POST /api/designer/chat` accepts `quickSetup: true` (optional). With it the
service adds one directive to the Design Assistant's instructions for that
turn: *the person is in Simple setup and has described the agent; without
asking a question unless the description is unusable, set a short name and
role, write its instructions, choose the lowest offered model that can do the
work (`availableModels` arrives cheapest first), switch `web_search`,
`web_fetch` and `http_fetch` on only if the work needs public or current web
information and off otherwise, then say in at most two sentences what was
chosen and why.* The flag is a mode the client is in, not a reading of the
message.

## Surface

| Screen | Element | Goes to |
|---|---|---|
| New agent (`/admin/agents/new`) | header tabs **Create · Advanced** (`?mode=create\|configure`) | Create is the landing tab unless the person's preference is Advanced; pressing Create agent opens the new agent's conversation |
| An agent's page › Settings | the same groups as New agent's Advanced | — |
| Advanced sidebar group | **Default model levels**, instance operator only | `/admin/advanced/model-levels` — home of the installation's ladder and estimates |
| Admin › AI models, organisation scope | Simple model choices gains **Use the installation's defaults / Set this organisation's own** when the installation has a ladder | — |
| Simple setup, no ladder anywhere | the ordinary model field, and for the operator a link to Default model levels (for an organisation admin, AI models) | — |

### New agent

Revised 2026-10-10 (Jakub): New agent has **two** modes over the one draft, and
the Simple form is folded into Advanced. An existing agent's Settings tab keeps
its Simple | Advanced switch as described below.

`CREATION_MODE_VALUES = ['create', 'configure']`, labelled **Create** and
**Advanced**. With no `?mode=`, the tab is `create`, or `configure` when the
preference is `advanced`; choosing a tab writes the preference (`simple` for
Create). The form and the conversation live above both tabs, so nothing is
lost moving between them, and nothing exists until Create agent is pressed.

**Create** is the page's one conversation with the Agent Designer, and the
only place it appears. The first message is the description: it is sent with
`quickSetup` and the levels, so the whole draft — name included — is filled in
one turn. Which message is the first is the conversation's length, never a
reading of its content. Beside the chat from `64rem`, `AgentDraftSummary`
shows the draft taking shape — avatar tile, name, role, level, web on or off,
private or shared — with **Edit details**, which opens Advanced.

**Advanced** is four groups, each one frame, with long field help left to
assistive tech (`.agent-form-terse`):

1. **Identity** — avatar row; Name and Role side by side from `md`.
2. **What it does** — Instructions; manner under **More options**.
3. **Model** — the level cards (below); exact model, effort, working context,
   run limits and voice under **More options**, which a card's "exact model"
   link opens.
4. **Access** — three switches (public web, Shared with the team, To-dos) and
   the tool picker under **Tools and apps**. Every yes/no here is a switch;
   visibility is no longer a segmented choice on this page.

Create agent is the header's primary action in both modes. While
`form.blocker` holds, the button is disabled and carries the reason as its
title; no strip appears above the form. A failed save is a danger notice.

**Start over.** The draft and the conversation are kept across visits
(navigation §15: nothing asks "discard changes?"), so throwing them away is an
explicit act: **Start over**, in the draft panel and at the foot of Advanced,
shown once something has been typed or said. Creating the agent clears both.

**After Create.** `NewAgentPage` opens the agent's one-to-one conversation
through `useAgentDmDoorway`, in place of the flow (`replace`), so Back returns
to where New agent was pressed. The conversation is the agent's real one and
nothing marks the visit: there is no server capability to run an unsaved
draft, so there is nothing to preview. The way back to the agent's setup is
**Open agent page** in the conversation's header, which opens the agent's
page for whoever may read it. If the conversation cannot open, the agent's page
replaces the flow instead. "Continue in chat" is not offered while creating.

A "Preview" strip stood over that first visit until 2026-11-10 — "You are
trying out {name}. Nothing here changes how it is set up.", **Edit agent** and
**Done**. It changed nothing: the sentence is true of every conversation, Done
only dismissed the strip, and Edit agent repeated a doorway the conversation
already had.
It was removed with its router state.

A new agent's **Short description** (`role`) starts empty and shows its
placeholder. It used to start as the word "assistant", a value that whatever a
person typed next was added to; a blank one is still saved as `assistant`.

### The level cards (`CapabilityChoice`)

A radio group: real radios, one arrow-key stop. One card per `ladder` level
whose model is among the form's options, cheapest first; from `md` they sit
side by side (`repeat(auto-fit, minmax(13rem, 1fr))`), stacked below.

```
(•) ▂▃▅▆█  Standard                         [Suggested]
    A good balance of cost and quality for most work.
    1,000 credits ≈ 400 replies or 30 longer tasks
    Runs on GPT-5 mini · OpenAI                       (10px)
```

- The estimate line is printed only for a level that has one; with both
  figures "≈ R replies or T longer tasks", with one, that one. Numbers use the
  active locale's grouping.
- Under the group, when any card has an estimate: "Estimates for typical work
  at today's model prices. What an agent actually uses depends on the work."
- **Custom** card, last, only when the selection is not a level: the model's
  own name (a plan's funding label as the picker words it), "Set in Advanced",
  selected, and choosing a level replaces it.
- Levels that resolve but none of whose models may be used here: the picker's
  existing "none available" sentence, then the ordinary `AgentModelField`.
- No ladder at all: the ordinary `AgentModelField` in this section's place.

A new agent starts on the lowest offered level (`useAgentConfigForm`'s leading
model now prefers the ladder's first offered level over the catalogue's first
entry, in both modes).

### An agent's Settings tab

Revised 2026-10-10: the tab has no Simple | Advanced switch. It is the groups
New agent's Advanced uses, so an agent reads the same before and after it is
created:

1. **Identity** — Name and Short description, side by side from `md`.
2. **Model** — the level cards, with the exact model, effort, working context,
   run limits and voice under **More options**; for a built-in agent, or one a
   person may only fund, those fields as they stand. The doorway line to
   Connected accounts or AI models follows.
3. **Access** — Shared with the team, a fixed switch (visibility is chosen at
   creation), and To-dos.
4. **Ownership**, then **Delete this agent**.

Instructions is one group, **What it does**: the instructions, manner under
**More options**, and the Checklists link row; the agent's documents follow.

**Saving and leaving.** `AgentSaveBar` closes the page only while there is
something to save or a refusal to read, with **Discard changes** beside Save.
`AgentLeaveGuard` asks before a person leaves an agent with unsaved changes —
New agent included — with **Stay** and a destructive **Discard changes**,
which throws the changes away and leaves. Moving between the agent's own tabs
never asks. This is the one sanctioned exception to navigation §15.

The field once labelled Role is **Short description**: free text shown beside
the agent's name; it steers nothing.

### Advanced › Default model levels

`/admin/advanced/model-levels`, `SuperAdminGate`, registered in
`router-lazy-pages.ts`, `router.tsx`, `admin-nav-items.tsx` (+ its translation
key) and the Advanced pattern in `admin-organization-surfaces.ts`.

- The ladder editor of AI models (`ModelTierLadder`). Under each level that
  has a model, one read-only line from `preview`: "Shown to people now:
  10,000 credits ≈ 2,400 replies or 100 longer tasks"; "The estimate appears
  once this is saved." for a model changed and not yet saved; "No price is
  published for this model, so people see no estimate."; nothing when no
  conversion is set.
- **Show what this many credits buy** `[ 1000 ]` and **Credits used per US$1
  of model cost** `[ 1300 ]`, side by side from `md`. The second may be
  blank — this Nessie does not charge credits — and then no estimate is shown
  anywhere. Its help says 1,000 credits are US$1, so 1,300 is cost plus 30%,
  and that it must match the tariff in UnlikeOtherAI.
- **Offer only these in the model picker** — the `enabled` default.
- **Organisations can't set their own levels** — the lock.
- No Save: the whole value is written each time it changes — a model, a
  switch at once, a level's name once it rests or is left, a number when it
  is left — and one status line says how it went. It is sent even with no
  level, since the two numbers stand on their own; a number out of range is
  held on its field, unsent. The catalogue-unreadable notice as on AI models.
  A saved level whose model Ledger withdrew is flagged on its row.

## Who builds what

| Wave | Owner | Scope |
|---|---|---|
| 0 | Fable (done first) | this document; the schemas above, built; the admin UI of every surface above with its facades and `en-GB` copy; a fixture page to look at it |
| 1 | Opus | `InstallationSetting` migration; resolver, `above`, `ladder`, estimates, locks; the installation routes and audit event; organisation `value: null`; preference accepted; every construction site of the widened types; API + DB tests |
| 2 | Opus | Designer `quickSetup` directive and its tests against the mock model |
| 3 | Opus | the six other locales; admin unit tests; the fixture suite `test:e2e:agent-setup` (1280 and 390 px) and repairs to suites the new landing tab or the organisation source choice move; read-cache fixture |
| 4 | Opus | standards (`inference-model-availability.md`, `scoped-settings.md`), `AGENTS.md` / `CLAUDE.md` lines, real-stack walk |

## As built — wave 0

Looked at on Minis at 1280 and 390 px. The fixture suite
(`pnpm --filter @nessie/admin test:e2e:agent-setup`: `run.mjs` over
`harness.mjs`, `new-agent.mjs`, `settings.mjs`, `levels.mjs`) asserts
Verification cases 1–10 and photographs every screen.

| Piece | Where |
|---|---|
| Level cards, their options and estimate wording | `admin/src/components/features/agents/setup/CapabilityChoice.tsx`, `capability-options.ts`, `CapabilitySection.tsx` |
| Web question as tool policy | `setup/web-access.ts`, `WebAccessSwitch.tsx`, `useAgentWebAccess.ts` (existing agent; uses `ordinaryToolOptions` from `facades/designer/tool-catalog.ts`, shared with the Access tab) |
| First-message draft | `page/NewAgentFlow.tsx` `describe`; `facades/designer/hooks.ts` `send(message, { quickSetup, availableModels })` |
| New agent | `page/NewAgentFlow.tsx`, `setup/AgentDraftSummary.tsx`, `designer/AgentCreationModeTabs.tsx`, `providers/useDirectConversationNavigation.ts` (`useAgentDmDoorway`) |
| Settings tab | `page/AgentSettingsTab.tsx`, `page/AgentSaveBar.tsx`, `page/AgentLeaveGuard.tsx` |
| Form | `page/useAgentConfigForm.ts`: `capabilityChoices`, `hasModelLadder`, `modelLadderSettled`, `referenceCredits`; the leading model prefers the ladder |
| Preference | `facades/auth/hooks.ts` `useAgentSetupModeSetting` |
| Installation | `pages/admin/ModelLevelsPage.tsx`, `features/model-tiers/InstallationModelLevels.tsx`, `installation-tiers-draft.ts`; `ModelTierLadder` `renderExtra`; the preview line `installation-model-levels-preview-<n>` |
| Estimate wording | `features/model-tiers/estimate-copy.ts`, shared by the cards and the setup page |
| Organisation inherits | `features/model-tiers/ModelTiersSettings.tsx`, `model-tiers-draft.ts` (`canInherit`, `inheritedValue`); team chips in `pages/settings/team/TeamOverridesPage.tsx` |
| Facade | `facades/inference-models/model-tiers.ts` `useInstallationModelTiers`, `useSaveInstallationModelTiers` |
| Copy | namespace `agentSetup`, translated in all seven languages; counted nouns carry each language's plural forms. `shell.json` `modelLevels` likewise |
| Fixture | `admin/e2e/agent-setup/` (`NESSIE_AGENT_SETUP_E2E_FIXTURE`): `fixture.tsx` documents `?scenario=`, `fixture-data.ts` `?levels=`; writes, Designer requests and unanswered reads are on `window.__agentSetupFixture` |

Test ids: `agent-capability`, `agent-capability-level-<n>`,
`agent-capability-estimate`, `agent-capability-custom`,
`agent-capability-doorway`, `agent-web-access`, `agent-suggest-setup`,
`agent-suggest-note`, `agent-open-advanced`, `agent-setup-mode`,
`agent-setup-mode-simple`, `agent-setup-mode-advanced`,
`installation-model-levels`, `installation-model-levels-level-<n>`. New
agent's tabs are `agent-creation-mode-tab-simple|configure|create`.

Deviations from the sections above, all deliberate:

- The estimate copy is built from counted parts (`replyCount`, `taskCount`)
  so each language pluralises its own nouns.
- The Custom card appears only beside real cards. Where no level is usable
  the model field stands in, so a new agent never reads as "chosen in
  Advanced" for a model nobody chose.
- A level is marked Suggested only when the Design Assistant called
  `set_model` in that run (`NewAgentFlow` records its tool calls for
  `useQuickSetup`), and a run that is stopped or refused puts the person's
  description back in the field the assistant had begun to rewrite.
- "A level with one figure prints one" is pinned by `estimate-copy`'s unit
  test, and the setup page's "No price is published" line is not exercised:
  no fixture level produces either now that the figures are computed.
- A new agent left without an avatar gets a generated one on create.

As built — the server (wave 1 and 2): the walk is
`packages/team-admin/src/model-tiers-cascade.ts`, composed in front of
`resolveScopedSetting` rather than as a second ordering; estimates and the
60-second in-process price hold are `model-tier-estimates.ts`; the
installation's read and write are `model-tiers-installation.ts`. An
installation value with no levels saves without a catalogue check. The quick
setup directive also tells the Design Assistant to change no other tool. The
generic `GET /api/settings/scoped` still reads only organisation and team
rows. `assertNoPricing` in `api/test/model-tiers-routes-postgres.test.ts`
pins that no answer to a non-operator carries a price, a rate or a token
figure.

Not run by the server wave: the full API suite (the model-tier, Designer,
preference, catalogue and scoped-settings files ran against Postgres), worker
tests, and anything against a real Ledger price list.

Not run by the admin wave: the navigation, sidebar-menus and
sales-ui-verification suites (the last two were edited or judged unaffected,
not executed), and the six translated languages at real control widths.

## Verification

Fixture suite cases (wave 3), each at both widths unless said:

1. New agent lands on Create; with the preference `advanced`, on Advanced;
   switching writes the preference once per change. (The `e2e/agent-setup`
   new-agent journey still drives the retired Simple tab and needs rewriting.)
2. Three levels with estimates: cards in level order, the estimate line per
   card, the footnote; a level with one figure prints one; a level whose model
   has no published price prints no line; an installation with no conversion
   (`levels=bare`) prints none and no footnote.
3. Choosing a card posts that level's `(provider, model)` on Create; the web
   switch off posts `web_search`, `web_fetch`, `http_fetch` as `false` and on
   posts none of them.
4. Suggest a setup: the request carries `quickSetup: true` and the ladder's
   options cheapest first; the played tool calls fill name, role, instructions,
   level and web; the level is marked Suggested and stays marked after another
   is chosen; Stop ends the run; a `CREDITS_EXHAUSTED` refusal is worded.
5. No ladder: the model field instead of cards. A ladder with nothing usable:
   the "none available" sentence.
6. Settings on an agent on a level: Simple shows it selected; on a model
   outside the ladder: Custom, selected; choosing a level and saving sends it.
7. Settings' web switch: one `PUT` with only ordinary keys; a refused write
   puts the switch back and says so.
8. A built-in agent and a reader: no switch, today's tab.
9. Default model levels: five rows, the preview line under each saved level,
   a changed model written at once as one `PUT` with the whole value
   (`referenceCredits`, `creditsPerUsd` — blank as null — `enabled`, `tiers`
   without estimates) and `locked`, the answer's new preview drawn, a
   conversion out of range refused on its field and not sent, no Save button;
   not the operator: the gate's sentence.
10. AI models, organisation: with an installation ladder the source choice
    appears, and choosing "use the installation's" shows it read-only and
    sends `value: null` at once; under an installation lock the section is
    greyed and says the installation locked it.

API and database (wave 1): the cascade at each of the six row combinations,
both locks, an estimate on an organisation's and a team's own level from the
installation's two numbers, estimates null with no installation value, with a
null conversion, for an unpriced model and when the price read fails (the
levels still answered), `referenceCredits` null without estimates, `preview`,
each refusal code, the audit row, tenant isolation of organisation rows, and
one test shown failing with the resolver's installation step removed.
`estimateModelTierYield` itself is unit-tested in `@nessie/schemas`: the
worked figures below, rounding down to two significant figures, less than one
as null, a free model as null.

Worked figures at 1,300 credits per dollar and 10,000 reference credits:
$0.05/$0.40 per million → 12,000 replies, 540 tasks; $0.25/$2 → 2,400 and
100; $3/$15 → 230 and 10; $15/$75 → 46 and 2.
