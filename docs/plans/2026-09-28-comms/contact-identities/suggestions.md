# Suggestions

A suggestion is a persisted, dismissible claim with evidence. Two kinds:

- **merge**: contacts A and B in one team are one person;
- **link**: contact A is CRM record R in the team's authority, and no contact
  in the team is linked to R yet. When a contact is already linked to R, the
  claim is a merge suggestion with that contact instead, so one fact never
  produces both.

Nothing in this chapter acts. A suggestion only ever becomes a merge or a link
through the review dialog ([surfaces](surfaces.md) §5) or its API
([api](api.md) §2).

## 1. Evidence

Evidence is a closed list of structural facts (`AGENTS.md:162-177`). Each
entry names the identity and, where it applies, the record that carries the
matching value; the value itself is not copied into the row.

| Kind | Fact | Produces |
| --- | --- | --- |
| `crm_phone` | A record's phone, normalised to E.164, equals a WhatsApp identity's `senderKey` | `link`, or `merge` with the contact linked to that record |
| `crm_email` | A record's email, normalised by `normalizeAddress`, equals an email identity's `senderKey` | `link`, or `merge` likewise |
| `instagram_handle` | Two Instagram identities under different `providerScope`s carry the same non-null `handle` | `merge` |
| `provider_link` | An adapter supplies a cross-account link as a structured field. No adapter does today; the kind exists so the enum is closed. | `merge` |
| `agent` | An agent's tool call names two contacts and a reason (§5) | `merge`, ranked last |

Phone normalisation for a CRM value: strip spaces, dots, dashes and
parentheses; `00` prefix becomes `+`; a value without `+` after that is
refused (no country guessing). Two WhatsApp identities with the same number
are one identity row ([identity model](identity-model.md) §5 unique), so
`phone` is never identity-to-identity evidence; the same holds for email.

**Names are not evidence.** Respond.io's "same name, one with no channels"
pair is a record-to-record duplicate, which the CRM owns: DeepCRM's
`crm_find_duplicates` (`deepcrm.live/api/src/mcp/tools/search.ts:30-40`)
runs its configured rules (`exact | normalized | fuzzy`,
`deepcrm.live/packages/schemas/src/matching.ts:8`) and HubSpot has its own
duplicate management. Nessie offers the doorway ("Open in DeepCRM" / "Open in
HubSpot" on the record) and no second matcher.

Evidence is stored as JSON on the row:

```ts
type SuggestionEvidence =
  | { kind: 'crm_phone' | 'crm_email'; identityId: string; authorityId: string; providerRecordId: string }
  | { kind: 'instagram_handle'; identityIds: [string, string] }
  | { kind: 'provider_link'; identityIds: [string, string]; providerRef: string }
  | { kind: 'agent'; agentId: string; runId: string; reason: string }
```

Ranking in every list: rows with more than one distinct kind first, then by
kind in the table's order, then newest `firstSeenAt`.

## 2. When evidence is evaluated

Reads of the CRM run under a principal. HubSpot's is the team's service token
(`customer-provider-resolution.ts:66-71`); DeepCRM's is the viewing person's
own connection (`:76-87`) and has no background principal. That fixes where
each evaluation can run.

| Trigger | What runs | Principal | Evidence kinds |
| --- | --- | --- | --- |
| A new identity is created at ingestion (`comms-mailbox-sync.ts:208`, future adapters) | `evaluateSuggestionsForIdentity(identityId)` after the intake transaction commits | The sync's actor for local evidence; the team token for HubSpot | `instagram_handle` locally; `crm_phone`/`crm_email` for HubSpot only |
| A person opens a contact or a conversation's customer panel | `evaluateSuggestionsForContact(contactId)` inside the read, once per 60 s per (contact, viewer) | The viewer | `crm_phone`/`crm_email` for DeepCRM and HubSpot |
| A record link is created or changed | `evaluateSuggestionsForRecord(authorityId, recordId)`: the record's phone and email against every other contact's identities in the team | The linking person | `crm_phone`/`crm_email` |
| An identity moves (merge, split, unmerge) | Re-key open rows ([merge](merge.md) §3); no new lookups | — | — |
| Migration backfill | `evaluateSuggestionsForTeam(teamId)` once, HubSpot teams only | Team token | as ingestion |

Facade additions the evaluators need, on `CustomerProvider`
(`customer-provider.ts:4-8`):

```ts
findByIdentity(input: { email?: string; phone?: string }): Promise<CommsCustomerSummary[]>  // exact, ≤ 10
get(recordId): Promise<CommsCustomerSummary | null>  // summary gains emails: string[]; phones: string[] (normalised)
```

- HubSpot: `POST {BASE_URL}/search` (`hubspot-customer.ts:25,149-155`) with
  a `filterGroups` `EQ` filter on `email`, and on `phone` and `mobilephone`
  for the E.164 value; `PROPERTIES` (`:26`) gains `phone` and `mobilephone`.
  Verify the filter property names against the portal at implementation.
- DeepCRM: `crm_records_query` (`deepcrm-customer.ts:88-90`) with a filter on
  `emailAttribute` / `phoneAttribute` (grammar per `crm://help/filtering`);
  when `phoneAttribute` is unset, phone evidence is skipped.

Every evaluation is bounded: one lookup per identity, ten results, the
provider's 10 s timeout. A `CustomerProviderError` ends the evaluation
silently; suggestions are a convenience and an outage must not surface as an
error on an unrelated screen.

## 3. Prisma

```prisma
enum CommsContactSuggestionKind { merge  link }
enum CommsContactSuggestionStatus { open  dismissed  applied  stale }

model CommsContactSuggestion {
  id               String                       @id @default(uuid()) @db.Uuid
  organizationId   String                       @map("organization_id") @db.Uuid
  teamId           String                       @map("team_id") @db.Uuid
  kind             CommsContactSuggestionKind
  status           CommsContactSuggestionStatus @default(open)
  // Deterministic identity of the claim; see below.
  pairKey          String                       @unique @map("pair_key")
  contactId        String                       @map("contact_id") @db.Uuid
  otherContactId   String?                      @map("other_contact_id") @db.Uuid   // merge
  authorityId      String?                      @map("authority_id") @db.Uuid       // link
  recordType       String?                      @map("record_type")                 // link
  providerRecordId String?                      @map("provider_record_id")          // link
  evidence         Json
  firstSeenAt      DateTime                     @default(now()) @map("first_seen_at")
  lastEvaluatedAt  DateTime                     @default(now()) @map("last_evaluated_at")
  resolvedAt       DateTime?                    @map("resolved_at")
  resolvedByUserId String?                      @map("resolved_by_user_id") @db.Uuid
  resolution       String?                      // dismissed | merged | linked | unmerged | stale

  contact      CommsContact  @relation("CommsContactSuggestionContact", fields: [contactId], references: [id], onDelete: Cascade)
  otherContact CommsContact? @relation("CommsContactSuggestionOther", fields: [otherContactId], references: [id], onDelete: Cascade)

  @@index([organizationId, teamId, status, kind])
  @@index([otherContactId])
  @@map("comms_contact_suggestions")
}
```

`pairKey`:

- merge: `merge:${teamId}:${min(a, b)}:${max(a, b)}` (string order), so a
  pair exists once whichever side was evaluated first;
- link: `link:${teamId}:${contactId}:${authorityId}:${providerRecordId}`.

A unique column, rather than a composite unique, because Postgres treats the
nullable columns as distinct and would allow duplicates.

## 4. Dedupe and dismissal

- An evaluation that finds evidence `upsert`s by `pairKey`: on insert the row
  is `open`; on hit it replaces `evidence` and `lastEvaluatedAt` and **never
  changes `status`**. A dismissed pair stays dismissed however often the
  evidence recurs. That is the property the red-then-green test in
  [delivery](delivery.md) §4 pins.
- A person may reopen a dismissed row from Contacts › Merge suggestions ›
  Dismissed; that is the only path back to `open`.
- `applied` is set by the merge or link that consumed the row; `stale` is set
  when an evidence side disappears (an identity moved away, a record link
  revoked, a contact merged) and no remaining evidence holds. Re-keying on a
  merge is in [merge](merge.md) §3.
- A merge or link performed without a suggestion (manual pair) marks any
  matching open row `applied` too.

## 5. Entitlement and model judgment

- A row is visible iff its `teamId` is in `visibleCommsTeamIds`
  (`access.ts:8-42`). Both sides of a merge pair are in that team by
  construction, so "may see both sides" is one check.
- A `link` row is read with the record fetched live under the viewer; when
  the provider answers null or `UNAUTHORIZED` the row is withheld, not shown
  as restricted, because a suggestion about a record the viewer cannot see
  drives no decision.
- Dismiss and reopen require the merge standing in [api](api.md) §4.
- **Model judgment.** Deterministic code never reads a name or a message to
  decide identity. A model may: a person says "I'm the one who wrote to you on
  Instagram yesterday" and the triage agent can judge that. That judgment
  enters this system only as a suggestion of kind `agent`, filed by a tool
  (`contact_suggest_merge({ contactId, otherContactId, reason })`) that checks
  the run's Clients entitlement to both contacts, records `agentId`, `runId`
  and the reason, and feeds the contact facts it read into the disclosure sink
  ([disclosure boundaries](../../../standards/disclosure-boundaries.md)). It
  ranks last, is labelled with the agent's name, and is reviewed by a person
  like any other row. The tool ships with the agent-triage work, not in
  [delivery](delivery.md); the enum value exists from wave 1 so no migration is
  needed then.
