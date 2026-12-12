# DeepWater research user interface

Chapter of the [DeepWater standard](../deepwater.md).

A person reaches DeepWater research from wherever they stand, and every doorway
opens the same surfaces (`admin/src/components/features/deep-water/`, facades in
`admin/src/facades/deep-water/`). The launcher form, its mode selector and
custom controls, and the chat card that opened it are gone; an older chat
card's `open_deep_water_research_launcher` action opens a new brief with its
question, coming back where that card sits — its conversation, read from the
message feed it is in (`feed-conversation.ts`, so a drawer or a Threads inbox
card names its own), its thread and its reply thread. With no brief host on
the screen it goes to that conversation, which opens the brief itself.

- **One brief dialog, one host per screen.** `ResearchBriefDialog` is the only
  surface for agreeing, starting and following a research: the question and
  background open a brief; then the conversation with DeepWater's planner (who
  wrote each turn from Nessie's own `turnAuthors`, "replying" with the elapsed
  time, a failed turn with Send again, one-tap suggested answers that name the
  question they answer), editable pillars, eight negotiated settings under
  translated labels with attribution for the person's own choices ("Let
  DeepWater choose" releases them), the planner's assessment with its suggested depth,
  the person-only "Publish on research.deepwater.live" switch (off by default)
  and Start, pinned to the foot of the dialog. `ResearchBriefHost` mounts it on
  a conversation (origin: that thread), on the Threads inbox (no origin of its
  own: each card's composer names its reply thread) and on Knowledge › Research
  (origin: the person's Personal Assistant conversation) and owns
  `?research=<runId>`, which is declared linkable state on the conversation and
  reply-thread routes, the Threads inbox and the Knowledge views
  (`deep-water-research-navigation.test.ts` pins those declarations, the host
  on each route and the Research button on each composer); a question a
  doorway hands over travels in router state, never in the address, and the
  host drops it with a replacing redirect once taken, so Back and Forward land
  on the conversation, never on a half-filled form. A doorway
  over another conversation than the screen's names that conversation
  (`NewBriefPlace`, `research-brief-origin.ts`), and "Start again" restarts a
  research where it was asked, reply thread included. A research started from
  the launcher, before briefs, has no brief (`GET …/:runId/brief` answers 404
  while `GET …/:runId` still answers the viewer), so the dialog shows where it
  stands and what it produced — status, outcome, artifacts and its Documents
  page — rather than calling the viewer's own research unavailable. A
  research's "the result will come back to this conversation" is said only
  over the conversation it was asked in (its card, or its brief over that
  thread); Knowledge › Research, the Threads inbox and a brief over another
  conversation say "the conversation it was asked in" (`researchShownIn`).
  The planner's working marker appears only while the research is drafting;
  a terminal research status takes precedence over a retained planner-turn
  snapshot, including after reopening a cancelled brief.
- **Edits are local until they ride on an action** (contract D4,
  amendments-fable F8). A setting is sent only when it differs from what
  DeepWater holds, because every key sent is a lock; pillars ride as a whole
  cleaned list. A sent action's edits stay on screen until the brief moves past
  the revision they were sent against. When the brief moves on under unsent
  edits — the planner answered, or a reply or Start was refused as a revision
  conflict and the brief was fetched again — the edits are kept on top and the
  dialog says what DeepWater changed. The browser that sent an action holds it
  in that brief's stored draft until the brief says how it ended: a refusal
  lays its edits back under anything changed since and returns its words only
  to an empty reply box; a reply the planner could not answer returns its words
  to the box, and they are what Send again sends. Another browser, or a
  cleared draft, has nothing to put back. Every action carries an `actionId`
  that is reused only to retry the same body after a lost answer
  (`createIntentActionIds`). Where the body lives in a stored draft — a new
  brief's question and background, a reply and its edits, Start's edits — the
  key it was last sent with is stored in that draft before the request leaves
  and kept until the server has decided it (`useStoredIntentActionId`), so
  pressing the button again after closing the dialog or reloading replays the
  request instead of opening, and paying for, a second brief or planner turn.
  A lost answer never reads as a request that did not arrive: "Nessie didn't
  answer". Research drafts are keyed by the viewer
  (`draft:research-brief-new:<user>:<organisation>:<place>`,
  `draft:research-brief:<user>:<runId>`), so a second person on the same
  browser never sees another's unsent question.
- **Who may do what is the server's.** The dialog reads `viewer` from the view:
  an agent's brief is read-only for people, and its requester may only discard
  it; a finished research offers Retry import only where `canRetryDelivery`
  says so. Temporary handover or destination failures may retry with the same
  captured original permission. `requester_identity_changed` cannot be repaired
  by a newer login: the requester sees New research, opening the existing brief
  form without copying the old question, background or authority. Its local
  draft and creation key are separate from ordinary unsent research, which is
  preserved; any draft the person writes for this replacement is retained.
  An agent's brief uses the same doorway for its requester;
  other viewers get an explanation without an action. A new action's own
  authentication refusal remains separate and may ask its human to sign in.
  The blocked result never offers Retry, even if an older response contains
  `canRetryDelivery: true`.

- **A cancel is a state of its own.** `POST …/cancel` answers 202 once the
  cancel is recorded for the worker; the research stays open, with
  `pendingAction.kind === 'cancel'`, until DeepWater has stopped it. From the
  moment Discard or Cancel is pressed until then, the dialog says "Discarding
  this brief…" or "Stopping this research…" and offers neither the cancel again
  nor Start, and the brief is not edited (its unsent edits stay in the draft).
  The cancel mutation settles only once the run has been read again, so the
  cancel never reappears in between. A cancel that did not go through —
  DeepWater refused it, or could not be asked — comes back as the view's
  `cancelFailure` while the research is open: its words are said to whoever may
  cancel (`viewer.canCancel`), beside Cancel — at the brief's foot while it is
  being agreed, in the research's outcome once it has started (card, Knowledge
  row, dialog) — and Cancel is offered again; the brief conversation does not
  repeat a cancel's error. A refusal reads by the action refused
  (`briefActionFailure(error, action, viewerIsOwner)`): `DEEP_WATER_BRIEF_BUSY`
  on a cancel means the brief is still being opened, never that the planner is
  answering, and `DEEP_WATER_NOT_READY` names the readiness remedy for the
  viewer's role and refetches the products list, so a dialog holding a stale
  "ready" verdict gives way to `ResearchReadinessScreen`.
  A terminal answer to Discard, Cancel or opening a brief completes delivery
  through the watch's shared status follow-up immediately. Verified summary
  capture still precedes final delivery, including its identity and retry
  guards; a temporary summary read failure waits for the existing watch.
- **Every composer's Research button is always there** — the conversation's; a
  reply thread's and a Threads inbox card's, whose brief carries the thread's
  `rootMessageId` so the research card and its result land under that root; and
  the agent and person drawers', whose brief comes back to the conversation that
  drawer posts to. When the viewer cannot
  start research it says why in its label and opens `ResearchReadinessScreen`
  instead of a brief: an organisation owner or admin is sent to
  `/admin/apps/deep-water` to turn DeepWater on or update it; a member is told
  to ask either role, and an unlinked sign-in is asked to sign in again. The verdict is
  the products list's `research` readiness, read through
  `DeepWaterResearchReadinessSchema` (`readDeepWaterReadiness`); the admin never
  re-derives it. No deep-water entry, or one sent without a verdict (the API
  gives none outside a team), is `unavailable`. A products read that failed
  before any verdict was read (a later failed read keeps the last one), or a
  verdict outside the contract (an admin and API deployed at different
  versions), is logged once and said as "DeepWater's status couldn't be
  loaded" with Try again (`ResearchReadinessUnread`) — on the hero, behind the
  composer's button (whose label then claims no reason) — never as DeepWater
  being off or unreachable; `readinessCopy` throws on a state it has no words
  for rather than render an undefined title.
- **Management controls live on the `/admin/apps/deep-water` hero**
  (`DeepWaterTeamControls`): turn DeepWater on, off (confirmed) or update it to
  the brief tools — a team that needs updating is on, so an owner or admin is offered
  both Update and Turn off (`deepWaterTeamControls`). They, and the readiness
  screen's way to them, use `viewerIsOrganizationAdmin`, matching
  `requireOrgAdmin` on `PATCH …/team-enablement` and the
  [organisation administration standard](../organization-administration.md).
  The verdict's `viewerCanChangeTeam` also admits both roles for Cancel.
  A refusal because a research is still open
  (`LEDGER_DEEPWATER_ACTIVE_RUNS`, whose `details` name the run by id, status,
  origin and requester — `DeepWaterActiveRunConflictSchema`) shows that research
  by who started it and where it stands, never its question, with "Cancel this
  research" as the owner's own cancel. An accepted cancel leaves the block in
  place saying the cancel is requested and to try again once the research has
  stopped, with no second Cancel while it is on its way — also when trying the
  change again meanwhile is refused by the same research
  (`openResearchStanding`). An owner who may read the research watches its
  view there (refreshed by the realtime update): they see it stop, and a
  cancel that did not go through (`cancelFailure`) comes back with its reason
  and "Cancel again", however often the change has been tried since. One who
  may not read it (its read answers 404) learns only from trying the change
  again: refused by the same research after their cancel was accepted, they are
  told the cancel may not have gone through and offered "Cancel again" — a
  newer cancel replaces the one before, never doubles it. A verdict the admin
  could not read offers no change at all, only Try again.
- **Artifacts are one component.** `ResearchArtifactActions` — Download report
  (or summary) `.md`, Download sources `.csv`, Copy markdown, and "Open on
  research.deepwater.live" only when the view carries `publicUrl` — is used by
  the research card, the actions beside a result reply
  (`metadata.deepWaterNotice`) and Knowledge › Research rows. Downloads and
  copy read the stored artifacts through the run's viewer check, never the
  Knowledge page; the file name comes from `deepWaterArtifactFileName`, the
  same function behind the API's `Content-Disposition`. Where the browser will
  not copy, the markdown is shown selected for a manual copy, and a copy is
  never claimed that did not happen. A summary is called a summary everywhere.
- **Knowledge › Research pages forwards only on the server.** The brief API
  keeps only the rows the viewer may see, so it returns no `prevCursor`;
  `useResearchRunList` pages with `usePagedList`'s `backward: 'trail'`, which
  keeps the cursors already walked through in the address (`trail`,
  `cursor-trail.ts`), so Previous, Back and a reload land on the same page.
  The API reads a bounded number of rows per request, so a page can be short —
  even empty — while `hasMore` is true: "No research yet" is only a first page
  with nothing further (`researchListPage`); an empty page with more keeps its
  pager and says older research may be further back, and a trail list's
  footer counts the rows on its page ("Results on this page: 7", the shared
  `pagination.onPage` translation)
  rather than a range its short pages would make wrong. Once the list honours
  `direction=backward` and returns a `prevCursor`, the trail goes and the list
  pages like every other.
- **Research progress uses the producer's facts.** `ResearchProgress`, drawn by
  `ResearchRunOutcome` and so on the card, a Knowledge › Research row and the
  brief dialog alike, renders Setup, Search, Research, Compile summary and
  Compile final report from `stages`. Completed stages show ticks; active
  stages spin independently, because source acquisition and synthesis can
  overlap. The status badge names the latest active stage. A saved `summary`
  opens in Documents immediately, including while final compilation continues
  and after later failure or cancellation. Terminal views retain these stage
  facts without a running clock. An older producer with no stage evidence
  keeps the existing phase, note and optional countable-step bar; elapsed time
  never advances a stage.
- **Output is a launch choice.** The requester's existing Start bar offers Full
  report or Summary only. It is stored in the same viewer-scoped brief draft
  as an uncertain Start's body and action key, surviving reload. Summary only
  sends the existing `outputTier` contract and renders four stages, ending at
  Compile summary; it does not describe the absent full report as a failure.
  This choice is separate from negotiated chapter detail and preserves the
  existing server-owned start, cancel and artifact authority.
- **Nothing polls.** `useDeepWaterRunEvents`, mounted once in
  `AdminShellLayout`, turns each content-free `integration.run.updated` into an
  invalidation of that run's reads for every viewer scope and of every research
  list; a `realtime.gap` refetches everything. Browser coverage:
  `pnpm --filter @nessie/admin test:e2e:research-brief` walks every state over
  a stubbed client — including a running card moving with each progress frame
  and the dialog leaving "replying" as its turn lands, with no request between
  two frames; `test:e2e:research-brief-real` walks the same doorways
  against the real API, worker and database, with Ledger's answers applied
  through the watch's own projection and announcer, because the pinned egress
  cannot reach a loopback Ledger or UOA; DeepWater's push is played on the
  wire, a signed progress event posted to the real receiver moving the room's
  card live. It cannot open a new brief: readiness stops at `unavailable`
  without a Ledger key and UOA signer.

- **Reports in Documents are readers.** A page carrying the structured
  `deepWaterReport` provenance marker opens `ResearchReportReader`: formatted
  Markdown, numbered citations, paragraph hover/pin and a sources panel on
  desktop, or the shared source sheet on a phone. References use the report's
  own explicit numbers, including gaps; array positions never imply citation
  identity. The reader uses the already-authorized document body and its embedded
  reference list, so sharing the document does not require access to a private
  research run. Missing source details are stated, never invented. Code examples
  do not create sources and remote images are not fetched while reading.
  Ordinary Markdown documents render headings, emphasis, lists, code and GFM
  tables; existing HTML pages retain the rich-text notes reader. Editing a stored
  Markdown document preserves its source format.
  Report code uses the shared focusable code viewport: long lines scroll within
  the block, without widening or shifting the document when a citation opens.
  Citation markers keep compact inline spacing for a mouse and 44 px targets
  under the shared coarse-pointer rule.

The scoped local headless check is `RESEARCH_AUTHORITY_ONLY=1` with the existing
research-brief runner at 390 and 1280 pixels. It stages a lost ordinary creation,
then creates separate briefs from withdrawn person and agent runs. The same
question and origin get fresh creation keys; returning to the ordinary draft
retains its own pending key. No old-run delivery is posted. The captures include
the empty repair form, the accepted creation and the restored ordinary draft.
`RESEARCH_SHOTS_DIR` preserves pictures outside the worktree. This controlled
browser check stays out of CI; original-proof admission has its API/database gates.

## Brief controls and report reading

The brief keeps research depth, report detail and report language visible.
Advanced settings contains source-search quality, source languages, recency and
writing style; report format (full report or summary) remains a separate launch
choice. Report detail offers brief, standard, detailed, exhaustive and
Dissertation. Dissertation explicitly sets `chapterDepth: exhaustive` and
`reportLength: dissertation`; other presets set their chapter depth and
`reportLength: standard`. Choosing a preset explicitly chooses both keys, even
when one matches an unlocked planner suggestion. Let DeepWater choose releases
both choices. Full snapshots default a missing report length to standard;
sparse seeds and edits never inject that default. The four research depths
remain independent, and summary-only skips final Dissertation composition.
Report length depends on the question and evidence, with no promised page count.
Archive categories remain outside this brief contract. Source languages and
report language are independent. A person's choices retain their attribution;
Water may override a lock only with an explanation, so the UI promises no
immutable setting. Attribution sits beside each setting label without a padlock,
and an explicit choice has a short explanation of the planner's override rule.
The planner's assessment is expandable.

The conversation has a visible reply label, and the launch action prevents
competing replies or setting changes while its acceptance is pending. Only the
action row stays pinned on a phone; options scroll above it. Start names the
selected full report or summary, and a public-publication notice stays beside
it when publication is enabled. Pillar action targets retain 44 px and share
their input row on desktop, stacking below the full-width input on phones.
All states continue
to use the server's readiness and viewer permissions.

Stage lists retain current producer notes, source counts and countable-step
progress while research runs. Terminal results keep the stage evidence without
an old running note or percentage. Result notices offer the Documents report
link as the primary action as well as secondary downloads. Source navigation offers both individual citations
and the whole reference list; Markdown reports never fetch external images or
turn credential-bearing, relative or executable URLs into links. These controls
are shared by cards, brief dialogs and the Research list.

Imported report and summary pages retain their canonical editor HTML. The API
adds a non-durable Markdown projection of the authorized current version, keyed
by version id, for the shared reader. Reading therefore includes later human
edits and never refetches the original immutable research artifact. Canonical
escaped references, linked URLs and soft-newline reference lists retain their
explicit citation numbers. Published-only document releases intentionally strip
provenance metadata and keep the safe standard rich-text reader; no private
marker or source panel is reconstructed for them. Report prose and source titles
use native automatic text direction for right-to-left content without changing
the surrounding interface language.
