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

The publisher of the first offers is a Nessie-operated organisation. A partner
authoring its own offers is phase 6 and adds a review step; nothing in the
model changes.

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
    "surfaces": { "sidebar": true, "api": true, "mailbox": "optional" },
    "connections": [
      { "key": "partner-system", "kind": "system", "required": true,
        "needs": { "read": ["sales", "payments", "expenses"], "write": ["expense-category"] } },
      { "key": "accounting", "kind": "app", "catalogue": "xero", "required": false }
    ],
    "routines": [
      { "key": "nightly-close", "trigger": "scheduled", "cron": "30 23 * * 1-5",
        "timezone": "merchant", "merchantMayChange": ["time", "days"] },
      { "key": "day-closed", "trigger": "event", "event": "partner.day_closed" }
    ],
    "approvals": {
      "record.create": "ask", "record.delete": "always_ask",
      "page.submit": "ask", "email.send": "always_ask",
      "merchantMayRelax": ["record.create"]
    },
    "model": { "tier": 3, "tierRange": [2, 4] },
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
- **`model.tier` is a level on the five-level ladder**
  (`packages/schemas/src/model-tiers.ts`), not a model name. The ladder is the
  merchant organisation's `inference.modelTiers` setting, written from the
  programme's defaults when the tenant is provisioned and locked there. An
  offer therefore survives a model being retired: the ladder changes, the
  offer does not.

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
   `always_ask` — is a new revision and a new consent.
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
revision, the member, the time, the locale and the version of the surrounding
copy. A tier 2 partner collecting consent in its own screen must send the
same hash back; the API refuses a hire whose hash does not match the
revision it names.

**Who may consent** is an owner or admin of the merchant organisation, by
UOA's answer.

**Consent is the grant authority, and needs no new one.** An organisation
owner or admin is already who the agent's Access tab lets grant protected
tools. Stamping writes those grants *as the consenting member*, inside their
ordinary authority. Nothing is granted by the partner, by the publisher or by
a system identity.

## Stamping

One service, `stampHire`, in `@nessie/team-admin`, called by the sidebar's
route and by the API alike. Every step is one of the existing writers, every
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
| 11. Create routines with the captured origin, paused | `createAgentTrigger` | Resumed at step 13 |
| 12. Create the mailbox, if the offer has one | Agent mailbox service | Send policy `approval` |
| 13. Mark active, resume routines, open the first conversation | Hire service | Emits `hire.created` |

## Who may change a hired agent

`assertAgentFieldAuthority` gains one arm: an agent with `embedHireId` is
written only by the hire service. A direct `PUT /api/agents/:agentId`
answers `AGENT_MANAGED_BY_HIRE`, the way a system agent answers
`SYSTEM_AGENT_IMMUTABLE` and a managed connector instance answers
`MCP_INSTANCE_MANAGED_BY_INTEGRATION`. The merchant's changes go through the
hire's overlay, which is how they survive a rollout.

This is deliberately not `systemManaged`: those rows are unique per
organisation and slug, immutable to everyone, and re-applied wholesale on
bootstrap.

## Approvals

Nothing about approvals is new; the offer only chooses when one is asked.

- A gated action parks the run and writes an approval card into the
  conversation it came from (`packages/team-admin/src/approval-card.ts`).
- A confirmation is answered by the member the run acts for; an approval by
  an owner or admin.
- For unattended work the card lands in the hire's work thread. Hired agents
  are team-visible, so every owner and admin can open that thread; the
  launcher's count and the Work tab link to it. There is still no list of
  approvals.
- A card expires as approvals do; an expired request fails its action and
  the report says so.
- The partner hears `approval.requested` and `approval.resolved` and may
  resolve one through the API only with a member assertion — as that person.

A standing answer ("don't ask again for stock purchases from this supplier")
is the `SendAuthorizationGrant` idea — a mode and a boundary — generalised.
It is not in the first phases; the first offers use the per-class policy.

## Routines

A routine is an `AgentTrigger` the hire owns.

| Kind | Trigger type | Fires |
|---|---|---|
| Schedule | `scheduled` | Cron in the merchant's timezone, as the consenting member |
| Partner event | `event` | A partner-declared event posted to `/api/partner/v1/events` |
| Mail | The mailbox's own delivery wake | Something arrives at the hire's address |

The merchant edits what the offer marks editable, from the Work tab. A
routine whose dependency is unhealthy — a rejected credential, a suspect
flow — pauses with a reason and resumes on an explicit press, per the Apps
standard's recovery rule.

## Hire states

```
 pending_consent ──► pending_payment ──► provisioning ──► active ◄──► paused
                          │                   │              │
                          ▼                   ▼              ▼
                       cancelled            failed     needs_attention
                                                             │
                                             active ◄────────┘ (re-authorise,
                                                                reconnect, confirm)
 active | paused | needs_attention ──► ending ──► ended
```

`needs_attention` always carries one of a closed set of reasons, each with a
remedy the sidebar names: `reauthorization_required`, `consent_required`,
`connection_unhealthy`, `funding_refused`, `partner_suspended`.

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

- **Written in the editor**, by Nessie staff ([console.md](console.md)).
- **Published from a working agent.** "Publish as an offer" on an ordinary
  agent's page builds a package from it — published know-how pages with an
  empty disclosure basis only, as the package plan specifies — and opens it
  as a draft revision. This is how domain experts build an employee by using
  one first.
- **Never from a system blueprint.** The package plan's rule stands: nothing
  turns a code blueprint into a package.

## What is deliberately not here

- **No merchant tool picker.** The merchant's decision is the access list.
- **No per-merchant fork of an offer.** A merchant that needs a different
  employee needs a different offer, or the full product.
- **No ratings, reviews or public marketplace.** The catalogue a merchant
  sees is its partner's listings. `docs/marketplace.md` remains the
  aspirational design for a general library; an offer is the `agent_package`
  item type that design's later phase names, and this plan does not build the
  library around it.
