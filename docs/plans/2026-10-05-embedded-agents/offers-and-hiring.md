# Offers and hiring

Part of [Nessie Embedded](overview.md). This chapter defines the thing that is
sold — the offer — and what happens between a merchant pressing Hire and an
agent existing in its team. It is where "our know-how" is packaged.

## What exists to build on

- **One creation chokepoint.** `createAgentRecord`
  (`packages/team-admin/src/agent-create.ts`) validates the owner and the tool
  policy, defaults the team and creates the agent with its home.
- **Instructions are two versioned documents.** `AGENTS.md` and
  `personality.md`, written only through `writeCanonicalAgentCore`, pinned per
  run in `RunCoreDocumentSnapshot`.
- **Protected tools are granted in a second step.** A create payload refuses
  them (`TOOL_POLICY_PROTECTED_INPUT`); they are granted afterwards through
  the explicit-grant writers, bound to a descriptor fingerprint.
- **A definition format has been designed.** The package-portability plan
  (`docs/plans/2026-09-17-agent-package-portability/`) specifies
  `nessie-agent.json`: structured config, core documents, know-how documents,
  checklists, triggers as definitions, and capabilities *declared, never
  carried*. It is not built.
- **"Approve an exact revision, then materialise" exists.** Outcome jobs
  approve an immutable `OutcomeJobSetupRevision` and create agents with
  reserved ids so the creation is retryable.
- **One definition stamped per organisation exists, in code only.**
  `GlobalAgentBlueprint` + `ensureGlobalAgent`: an advisory-locked upsert that
  re-merges policy and keeps each row's protected grants.

What does not exist: an agent template as data, versions of an agent's
configuration, a catalogue of offers, a staged rollout, or any way to stamp an
editable agent into another organisation.

## The four objects

```
EmbedOffer            the product: "Bookkeeper"
  id, publisherOrganizationId, key, name, status (draft | published | retired)

EmbedOfferRevision    one immutable version
  id, offerId, number
  manifest            the agent package manifest plus the offer extension
  manifestHash, accessHash
  status              draft | in_review | published | withdrawn
  publishedByUserId, publishedAt, notes

EmbedListing          a partner makes an offer hireable
  id, partnerId, offerId, pinnedRevisionId
  overlay             the partner's layer
  planRef             opaque reference to a UOA-owned plan; never a price
  status              hidden | listed | closed_to_new

EmbedHire             a merchant took a listing
  id, tenantId, listingId, offerRevisionId
  overlay             the merchant's layer
  status              (state machine below)
  consent             revision, accessHash, who, when, locale, copy version
  launchOrigin        the consenting member's captured origin
  healthReason
```

`Agent` gains one server-set column, `embedHireId`, beside `systemSlug`. It
marks a hire-managed agent, and nothing a caller sends can set it.

The publisher of the first offers is an organisation Nessie operates, whose
members author them as any team authors its agents. A partner authoring its
own offers is later work and adds a review step; nothing in the model
changes.

## The manifest

An offer revision's manifest **is** the package manifest, with one entry under
its `extensions`. Using the package format means an offer can be produced by
exporting a working agent, and that there is one builder and one parser for
both plans. Building that schema (`packages/schemas/src/agent-package.ts` in
that plan) is a prerequisite recorded in [delivery.md](delivery.md).

The package part carries what an agent is: name, role, portrait, voice,
effort, run limits, the two core documents, know-how documents with their
roles (`knowledge`, `procedure`, `template`, `example`), tool policy by
builtin id and by connector reference, checklists, and trigger definitions.
It carries no grant and no credential.

The offer extension carries what a product needs on top:

```json
{
  "works.nessie.offer": {
    "summary": "Records each day's takings and expenses…",
    "duties": ["Record daily takings", "Chase missing receipts", "Prepare the VAT summary"],
    "never": ["move money", "file a return", "read passwords or card numbers"],
    "agents": [
      { "key": "lead", "package": "#", "shownAs": "employee" },
      { "key": "vat", "package": "packages/vat.json", "shownAs": "assistant" }
    ],
    "surfaces": { "sidebar": true, "api": true },
    "connections": [
      { "key": "partner-system", "kind": "system", "required": true,
        "needs": { "read": ["sales", "payments", "expenses"], "write": ["expense-category"] } },
      { "key": "accounting", "kind": "app", "catalogue": "xero", "required": false }
    ],
    "routines": [
      { "key": "nightly-close", "trigger": "scheduled", "cron": "30 23 * * 1-5",
        "timezone": "merchant", "merchantMayChange": ["time", "days"] },
      { "key": "day-closed", "trigger": "partner_event", "type": "day_closed",
        "tools": ["partner-system:read", "documents", "report"] }
    ],
    "approvals": {
      "record.create": "ask", "record.delete": "always_ask",
      "page.submit": "ask", "email.send": "always_ask",
      "merchantMayRelax": ["record.create"]
    },
    "model": { "tier": 3, "tierRange": [2, 4] },
    "web": { "allowedHosts": [] },
    "limits": { "runCreditCapCeiling": true },
    "memory": false
  }
}
```

Three things about it:

- **`needs` names capabilities, not tools.** A connection's reviewed
  operations are tagged with the capability they serve
  ([api-connections.md](api-connections.md) → "Classes and capabilities"), so
  one offer works against any partner whose connection provides `sales:read`,
  through an API tool at one and a page flow at another.
- **`approvals` is the offer's policy over action classes**, on top of the
  structural gates that always ask (`STRUCTURALLY_APPROVAL_GATED_TOOL_IDS`).
  Its vocabulary is closed: `allowed`, `ask`, `always_ask`. `always_ask`
  cannot be relaxed by any layer.
- **`model.tier` is a level, not a model name, and resolving it is new
  work.** Nessie's five-level ladder (`packages/schemas/src/model-tiers.ts`)
  is "presentation, not authorization": it decides what a picker offers, and
  an agent keeps whatever model it was saved with. So a tier cannot simply
  be stored on a hired agent and left to follow a setting. Instead the
  programme keeps its own ladder — tier to provider and model — beside the
  offers; stamping resolves the offer's tier through it, validates the
  result with `assertAgentModelSelection`, and writes a real provider and
  model on the agent. Changing the programme's ladder is a rollout like any
  other change: hires are re-stamped in stages. An offer survives a model
  being retired because the ladder is edited once, not because anything
  resolves at run time.
- **`web.allowedHosts`** is the only way a hire that reads a partner's
  system may also fetch from the web; empty means the web tools are off
  ([security-and-compliance.md](security-and-compliance.md) → "Prompt
  injection").

## Multi-agent offers

A hire may stamp more than one agent: a lead and its specialists, wired with
`AgentSpecialist` rows so the lead delegates through
`agent_specialist_delegate` under one root budget. The merchant hires one
employee; the sidebar shows the lead, and lists specialists under it as
assistants. One hire, one consent, one bill line.

## Four layers and their locks

A hire's effective definition is resolved from four layers, most specific
last, stopping at a lock — the `ScopedSetting` contract applied to agents.

```
offer revision ──► listing overlay ──► tenant policy ──► hire overlay
   (publisher)       (partner, all      (partner, one      (the merchant)
                      its merchants)     merchant)
```

| Field | Publisher | Partner (listing) | Partner (one merchant) | Merchant |
|---|---|---|---|---|
| Name, portrait, voice | Default | May set; may lock | — | May set if unlocked |
| Core instructions | Sets | Cannot read or change a Nessie-published core | — | — |
| House notes (an overlay appended to the working rules) | May seed | May add ("our returns policy is…") | May add | May add ("we close Mondays") |
| Tools and connections | Sets the maximum | May switch off | May switch off | May switch off |
| Approval policy | Sets; marks what may be relaxed | May tighten; may relax what is marked | May tighten | May tighten; may relax what is marked |
| Routines | Sets | May remove; may set defaults | — | May change time and days where allowed; may pause |
| Model tier | Sets level and range | May move within the range | May move within the range | — |
| Run credit cap | Sets a ceiling | May lower | May lower | May lower |
| Memory | Sets | May switch off | May switch off | May switch off |

Two rules make the table safe:

1. **A lower layer only ever narrows access.** Switching a tool off, asking
   more often, lowering a cap. Anything that widens — a new tool, a relaxed
   `always_ask` — is a new revision and a new consent. This is the
   difference from a plain scoped setting, where the most specific value
   simply wins: for fields that are a *choice* — a name, a routine's hour —
   the most specific unlocked layer wins; for fields that are *access*, a
   layer can only subtract.
2. **A lock comes back with the answer.** `resolveHireDefinition(revision,
   listing, tenantPolicy, hire)` returns each field with the layer that
   decided it, so the sidebar and the Console grey a control and say "Set by
   <partner>" instead of accepting an edit the server would refuse.

House notes are the one place a lower layer adds text the model reads. They
are stored as an overlay page per layer — the `PersonalAgentCoreOverlay`
precedent, an overlay on an immutable base — rendered after the working rules
under a heading that names their author, and framed as preferences, never as
instructions that can change the offer's limits.

## Know-how stays with its publisher

A Nessie-published offer's core documents and procedures are the product.

- The Console shows a partner the offer's summary, duties, access list and
  routines — not the instruction text.
- In the merchant's team the stamped know-how pages live in the agent's
  Documents home, write-restricted and absent from every listing a member
  reaches; the agent reads them through its ordinary document tools.
- The agent's instructions say not to recite them. A determined user can
  still extract much of a prompt from any model; the plan does not pretend
  otherwise. What cannot be extracted is the rest of the product: the
  reviewed connection, the site map, the procedures' upkeep, and the service.

## The access list and consent

The hire screen's list ([product-and-journeys.md](product-and-journeys.md) →
"Journey 2") is generated, never written by hand:

- **Reads and changes** come from the connection capabilities the effective
  definition holds, grouped by class.
- **"Read the pages you have open"** appears when the page grant is held.
- **Asks first** comes from the approval policy and the structural gates.
- **Never** comes from the offer's `never` list plus the programme's fixed
  limits.

Its normalised form is hashed (`accessHash`). Consent records that hash, the
revision, the member, the time, the locale and the version of the
surrounding copy.

**Where consent is given** is always Nessie's own frame, under the member's
own session — never a screen the partner drew and never an API field
(D19). The party that integrates must not be the party able to say the
customer agreed.

**Who may consent** is an owner or admin of the merchant organisation, by
UOA's answer.

**Consent is the grant authority, and needs no new one.** An organisation
owner or admin is already who the agent's Access tab lets grant protected
tools. Stamping writes those grants *as the consenting member*, inside their
ordinary authority. Nothing is granted by the partner or by the publisher.

Two later moments write grants and each has a stated authority:

- **An optional app connected after the hire.** Its tools do not exist at
  consent, and a grant is bound to a descriptor fingerprint, so nothing
  could have been granted in advance. Connecting is itself a decision by an
  owner or admin, on a card that lists the tools the employee will get;
  those grants are written as that person, then.
- **A rollout.** Re-pinning a grant whose tool kept its name and class is
  the hire service carrying an existing consent forward, the managed
  re-projection DeepCRM's tools already use; it is recorded as that and is
  not a new grant. Anything the consent did not cover waits for one.

## Stamping

One service, `stampHire`, in `@nessie/team-admin`, called once consent is
recorded. It is a second caller of the package plan's applier, and that
plan must be amended to say so: its invariants "one importer" and "an
update never touches grants" were written for a person importing a file
through the Agent Designer. A hire is a different authority — a recorded
consent — over the same writers. Every step is one of the existing writers, every
step is idempotent on the hire's reserved ids, and a failed step leaves the
hire in `provisioning` with a reason.

| Step | Writer | Note |
|---|---|---|
| 1. Resolve the effective definition | `resolveHireDefinition` (new, pure) | Fails if a required connection cannot be satisfied |
| 2. Ask UOA whether the hire is funded | Billing relay | [billing-and-metering.md](billing-and-metering.md) → "Admission" |
| 3. Reserve agent ids per `agents[].key` | Hire row | The outcome-job retry precedent |
| 3a. Create the hire's project | The project writers | One project per hire: its budget scope in UOA and, later, its task board |
| 4. Create each agent in that project, team-visible, `embedHireId` set | `createAgentRecord` | Ordinary tool keys only |
| 5. Write the core documents | `writeCanonicalAgentCore` | First version; later revisions append |
| 6. Provision know-how pages and overlays | `packages/knowledge` provisioning | Write-restricted; origin `import` |
| 7. Create the merchant's instance of each connection | Connector instance writers | Per-merchant credential, team scope |
| 8. Grant protected tools, as the consenting member | `setAgentExplicitToolAccessEntries` | Fingerprint-bound |
| 9. Wire specialists | `AgentSpecialist` writers | Acyclic, one root budget |
| 10. Create checklists | `AgentTodoTemplate` | Published state |
| 11. Create routines with the captured origin, paused | `createAgentTrigger`; the partner-event writer | Resumed at step 12 |
| 12. Mark active, resume routines, open the first conversation | Hire service | Emits `hire.created` |

## Who may change a hired agent

A merchant's account is a whole account, so a hired agent is visible in the
full product too, on its ordinary agent page. `assertAgentFieldAuthority`
gains one arm: an agent with `embedHireId` is
written only by the hire service. A direct `PUT /api/agents/:agentId`
answers `AGENT_MANAGED_BY_HIRE`, the way a system agent answers
`SYSTEM_AGENT_IMMUTABLE` and a managed connector instance answers
`MCP_INSTANCE_MANAGED_BY_INTEGRATION`. The merchant's changes go through the
hire's overlay, which is how they survive a rollout.

This is deliberately not `systemManaged`: those rows are unique per
organisation and slug, immutable to everyone, and re-applied wholesale on
bootstrap.

## Approvals

The offer chooses when an approval is asked. Two things about hires need
rules the existing machinery does not have.

- A gated action parks the run and writes an approval card into the
  conversation it came from (`packages/team-admin/src/approval-card.ts`).
- A confirmation is answered by the member the run acts for; an approval by
  an owner or admin.
- The partner hears `attention.changed` — a count — and can put a badge on
  its own launcher. It cannot see what waits and cannot approve.

**Placement.** Today, an approver who cannot see the conversation gets a
copy of the card in their Personal Assistant conversation. That still
happens — a merchant's account is a whole account — but the sidebar does
not show that conversation, and an owner who lives in the partner's product
would never find it. So when a staff member's own conversation needs an
owner's approval, the card is also placed in the hire's work thread, which
owners and admins can open from the sidebar. This is one new placement arm
in `approval-card.ts`, taken only for hire-managed agents.

**Expiry.** A request a run is parked on expires after thirty minutes
(`APPROVAL_EXPIRY_SUSPENDED_RUN_MS`) — right for an agent waiting in a busy
channel, fatal for a 23:30 routine whose owner is asleep. A hire's
unattended approvals take their expiry from the routine: by default the
start of the next working day plus a grace period, capped by the programme.
An expired request fails its action and the report says so; the routine's
next run starts clean and does not replay it.

There is still no list of approvals. The launcher's count and the Work tab
link into the conversations that hold them.

A standing answer ("don't ask again for stock purchases from this supplier")
is the `SendAuthorizationGrant` idea — a mode and a boundary — generalised.
It is not in the first phases; the first offers use the per-class policy.

## Routines

A routine is an `AgentTrigger` the hire owns.

| Kind | Trigger type | Fires |
|---|---|---|
| Schedule | `scheduled` | Cron in the merchant's timezone, as the consenting member |
| Partner event | A new kind ([partner-api.md](partner-api.md) → "Events in") | A declared event from the partner, confined to the tools the routine names |
| Partner task | The same kind ([partner-api.md](partner-api.md) → "Tasks") | A declared task type from the partner's backend; the instruction is the offer's own text, the context is data |

A routine fed by mail arriving at the hire's own address is Later: no agent
path reads an email attachment yet, and a reply built from hosted mail is
withheld from every reader outside that mailbox's own thread
([capability-matrix.md](capability-matrix.md) → `agent-mailbox`).

The merchant edits what the offer marks editable, from the Work tab. A
routine whose dependency is unhealthy — a rejected credential, a suspect
flow — pauses with a reason and resumes on an explicit press, per the Apps
standard's recovery rule.

## Hire states

```
 pending_consent ──► awaiting_funding ──► provisioning ──► active ◄──► paused
                          │                   │              │
                          ▼                   ▼              ▼
                       cancelled            failed     needs_attention
                                                             │
                                             active ◄────────┘ (re-authorise,
                                                                reconnect, confirm)
 active | paused | needs_attention ──► ending ──► ended
```

`awaiting_funding` means only "UOA has not yet said yes"; it is not a copy
of a payment's state, and nothing about why is stored.

`needs_attention` always carries one of a closed set of reasons, each with a
remedy the sidebar names: `reauthorization_required`, `consent_required`,
`connection_unhealthy`, `funding_refused`, `partner_suspended`,
`partner_unlinked`.

Ending a hire soft-deletes its agents through the existing delete path, which
revokes bindings, triggers, runs, mailbox and grants in one transaction.
What the agent produced for the merchant — reports, spreadsheets, task
history — belongs to the merchant's team and stays for the retention period.

## Rollout

Publishing a revision changes no hire. A rollout is its own object:

```
EmbedRollout
  listingId, fromRevisionId, toRevisionId
  stages            e.g. 1% → 10% → 100%, each with a soak time
  status            running | paused | completed | reversed
  per hire          applied | held_for_consent | skipped_paused | failed (reason)
```

For each hire in a stage:

1. Compare access. If the new `accessHash` describes a subset of what was
   consented, continue. Otherwise mark `held_for_consent`, set the hire's
   attention reason, and show the owner what changed with a Confirm. The hire
   keeps working on its old revision meanwhile.
2. Re-resolve the definition with the hire's own overlay.
3. Apply the difference through the same writers stamping uses: a new core
   document version, a merged tool policy (`mergeGenericAgentToolPolicy`
   keeps the hire's own switches), grants re-pinned for tools that kept their
   name and class — the DeepCRM re-projection precedent — and triggers
   updated in place.
4. Runs in flight are untouched: their core documents were pinned at
   admission.

A stage whose failure rate passes a threshold pauses the rollout. Reversing
re-pins the previous revision through the same steps. The Console shows a
rollout as counts per outcome with the held and failed hires listed by
merchant reference — never by anything from inside the merchant.

## Where offers come from

- **Written in the editor**, by members of the publishing organisation
  ([console.md](console.md)).
- **Published from a working agent.** "Publish as an offer" on an ordinary
  agent's page builds a package from it — published know-how pages with an
  empty disclosure basis only, as the package plan specifies — and opens it
  as a draft revision. This is how domain experts build an employee by using
  one first.
- **Not from a system blueprint, yet.** The package plan allows blueprint →
  package "one-way and later", and never the reverse; this plan does not
  bring it forward.

## What is deliberately not here

- **No merchant tool picker.** The merchant's decision is the access list.
- **No per-merchant fork of an offer.** A merchant that needs a different
  employee needs a different offer, or the full product.
- **No ratings, reviews or public marketplace.** The catalogue a merchant
  sees is its partner's listings. `docs/marketplace.md` remains the
  aspirational design for a general library; an offer is the `agent_package`
  item type that design's later phase names, and this plan does not build the
  library around it.
