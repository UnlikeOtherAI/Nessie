# Merge, unmerge and split

## 1. What a merge is

A merge says two contacts in one team are one person. It moves the merged
contact's identities and, where possible, its record link onto the survivor,
leaves the merged contact as a redirect, and records enough to undo it.
Conversations are not touched: they reach the contact through their streams
([identity model](identity-model.md) §3), so they follow the identities.

Nothing about permissions moves. A merge never widens who may read a
conversation, because reading is decided by endpoint visibility
(`access.ts:44-55`), not by contact.

## 2. Survivorship

| Question | Rule |
| --- | --- |
| Which contact survives | The person picks in the dialog. Default: the contact with an active record link; when both or neither have one, the older `createdAt`. |
| Identities | All of the merged contact's move to the survivor. The unique key `(org, team, provider, scope, senderKey)` cannot collide, because two contacts in one team never hold the same identity. |
| Record link, survivor has none | The merged contact's active link moves (`source` stays; activity `contact_record_linked` with `detail.via = 'merge'`). |
| Record link, both point at the same record | The merged contact's row is revoked with `revokedReason: 'merge_duplicate'`. |
| Record link, different records in one authority | The CRM section of the dialog decides (§4). Locally the survivor keeps the chosen record; the other link is revoked with `revokedReason: 'merge_superseded'`. |
| Record links in different authorities | Impossible: a team has one authority (`schema.prisma:11118`). |
| Conversations, assignment, state, drafts | Unchanged. |
| Lifecycle | The CRM's; unchanged unless the CRM merge changes it. |
| Suggestions | §3. |

## 3. Suggestions after a merge

For merged contact M into survivor S:

- the pair (S, M) row becomes `applied`, `resolution: 'merged'`;
- every other open row that names M is re-keyed to name S. When a row for the
  same `pairKey` already exists, the existing row's status wins (a dismissed
  pair stays dismissed) and the evidence lists are unioned;
- `link` rows naming M move to S unless S already holds an active link to that
  authority, in which case they become `stale`.
- judgement rows naming M are re-keyed to S the same way, keeping their
  verdicts as history; the merge itself is the person's answer for (S, M).

**As built:** open **and dismissed** rows naming M are re-keyed, so a person's
dismissal survives the merge; applied and stale rows keep their keys.

## 4. Writing through to the CRM

Only when both contacts hold active links to different records in the same
authority. The dialog shows the two records side by side (live summaries) and
the choice depends on the provider:

| Provider | Control | Call | Reversible |
| --- | --- | --- | --- |
| DeepCRM | "Also merge the records in DeepCRM", **on** by default | `crm_merge_records({ survivor_id, merged_ids: [other], reason })` (`deepcrm.live/api/src/mcp/tools/quality.ts:31-48`, input shape `packages/schemas/src/tools-merge.ts:6-22`) under the acting person's connection. Returns `merge_change_id`. | Yes, through `crm_unmerge` |
| HubSpot | "Also merge the contacts in HubSpot — this cannot be undone", **off** by default (overview, open question 1) | `POST {BASE_URL}/merge` with `{ primaryObjectId, objectIdToMerge }`, `BASE_URL` from `hubspot-customer.ts:25`; verify the merge path under that API version at implementation. | No |

Order of operations, deliberately local first:

1. The local transaction (§5) commits with `crmState: 'not_requested'` or
   `'pending'`.
2. When pending, the API calls the provider in the same request. Success sets
   `crmState: 'done'` and `crmMergeRef` (`merge_change_id`, or the surviving
   HubSpot id). `CustomerProviderError` sets `'failed'` with `crmError`.
   DeepCRM `APPROVAL_REQUIRED` (its `withApproval` wrapper, `quality.ts:34`)
   sets `'approval_required'`; a policy denial sets `'denied'`.
3. The response carries `crm.state`; the contact page renders it as a notice
   with **Retry** for `failed`, "Approve in DeepCRM, then retry" for
   `approval_required`, and nothing for `done` or `not_requested`. Retry is
   `POST /api/comms/contact-merges/:id/retry-crm`.

Local first because a local merge is reversible and a HubSpot merge is not; a
failure between the two steps leaves a state the page can name and a person
can finish, never a merged CRM record with two Nessie contacts.

**As built:** `CRM_APPROVAL_REQUIRED` answers 409 with the merge's result
(`mergeId`, `survivorId`, `crm`) in `error.details`, since the local merge
stands and the page needs its id to retry.

## 5. Prisma and the transaction

```prisma
enum CommsContactMergeCrmState { not_requested  pending  done  failed  approval_required  denied }

model CommsContactMerge {
  id                String   @id @default(uuid()) @db.Uuid
  organizationId    String   @map("organization_id") @db.Uuid
  teamId            String   @map("team_id") @db.Uuid
  survivorId        String   @map("survivor_id") @db.Uuid
  mergedId          String   @map("merged_id") @db.Uuid
  suggestionId      String?  @map("suggestion_id") @db.Uuid
  actorUserId       String   @map("actor_user_id") @db.Uuid
  movedIdentityIds  String[] @map("moved_identity_ids") @db.Uuid
  movedLinkId       String?  @map("moved_link_id") @db.Uuid      // link that moved to the survivor
  supersededLinkId  String?  @map("superseded_link_id") @db.Uuid // link revoked in favour of the survivor's
  crmState          CommsContactMergeCrmState @default(not_requested) @map("crm_state")
  crmSurvivorRecordId String? @map("crm_survivor_record_id")
  crmMergedRecordId String?  @map("crm_merged_record_id")
  crmMergeRef       String?  @map("crm_merge_ref")
  crmError          String?  @map("crm_error")
  mergedAt          DateTime @default(now()) @map("merged_at")
  unmergedAt        DateTime? @map("unmerged_at")
  unmergedByUserId  String?  @map("unmerged_by_user_id") @db.Uuid
  unmergeConflicts  Json?    @map("unmerge_conflicts")

  survivor CommsContact @relation("CommsContactMergeSurvivor", fields: [survivorId], references: [id], onDelete: Cascade)
  merged   CommsContact @relation("CommsContactMergeMerged", fields: [mergedId], references: [id], onDelete: Cascade)

  @@index([survivorId, mergedAt])
  @@index([mergedId])
  @@map("comms_contact_merges")
}
```

The merge transaction, in the pattern the claim route uses
(`api/src/routes/customer-comms-conversations.ts:232-259`: `updateMany`
guarded by revision, then the activity row):

1. `updateMany` survivor where `id, teamId, mergedIntoId IS NULL, revision = survivorRevision`
   → `revision + 1`; `updateMany` merged where `id, teamId, mergedIntoId IS NULL, revision = mergedRevision`
   → `mergedIntoId = survivor, revision + 1`. Either count ≠ 1 → 409
   `CONTACT_CHANGED` (or `CONTACT_MERGED` with `survivorId` when the merged
   contact already redirects).
2. `updateMany` identities `contactId = merged` → survivor; collect ids.
3. Record links per §2.
4. Suggestions per §3.
5. Insert `CommsContactMerge`; insert `CommsActivity` `contact_merged` on
   the survivor (`detail: { mergedId, identityIds, movedLinkId, supersededLinkId, crm }`)
   and on the merged contact (`detail: { survivorId }`).

Record-link writes take `withCustomerAuthorityLock`
(`packages/team-admin/src/comms-customer-authority-lock.ts`, used at
`customer-links.ts:93`) so an authority change cannot interleave.

**As built:** the transaction first row-locks both contacts in id order, so
two merges of one pair in opposite directions queue instead of deadlocking;
the loser's revision guard then fails and answers `CONTACT_CHANGED` (or
`CONTACT_MERGED` when the contact being merged already redirects, as step 1
says). A `merge_duplicate` revocation is recorded as the merge's
`supersededLinkId`, so an unmerge restores it.

## 6. Redirects

- `GET /api/comms/contacts/:id` on a merged contact answers
  `{ status: 'merged', survivorId }` after checking the survivor is visible;
  the admin replaces the route with the survivor's. Old links keep working
  ([architecture](../architecture.md) §2: "a deliberate merge retains audited
  redirects, checked against current access").
- Every list excludes rows with `mergedIntoId` set.
- A CRM record that DeepCRM has merged answers `crm_record_get` with the
  survivor and `redirected_from`, or `MERGED` with `redirect_to` when the
  survivor is hidden (`deepcrm.live/api/src/services/record-visibility.ts:60-87`).
  The facade's `get` follows one redirect and reports `redirectedFrom`; the
  record link is then rewritten to the survivor id with an activity row. A
  `MERGED` error renders the link as restricted.

## 7. Unmerge

Allowed while `unmergedAt` is null and the merged contact still redirects to
this survivor. It restores exactly what the merge moved:

1. Revision-guarded updates on both contacts; `mergedIntoId = null`.
2. The identities in `movedIdentityIds` that still belong to the survivor move
   back. Identities the survivor gained after the merge stay: a person decides
   where they belong through split (§8).
3. `movedLinkId` moves back; `supersededLinkId` is un-revoked when the
   survivor's active link is still the one it was superseded by, else it stays
   revoked and the response says so.
4. The (survivor, merged) suggestion is set to `dismissed`,
   `resolution: 'unmerged'`: the person has just said these are not one
   contact, and the evidence still holds, so an open row would return
   immediately.
5. `unmergedAt`, `unmergedByUserId`; activities `contact_unmerged` on both.
6. CRM, when `crmState = 'done'`: DeepCRM `crm_unmerge({ merge_change_id, reason })`
   (`quality.ts:50-60`); its `conflicts` (`tools-merge.ts:24-31`) are stored
   in `unmergeConflicts` and shown; DeepCRM restores nothing when any
   conflict exists, and the notice says the records stayed merged. HubSpot:
   no call exists; the restored contact returns without a record link and the
   notice reads "The HubSpot contacts were merged and cannot be separated;
   link this contact again if it needs its own record."

**As built:** standing is checked on the survivor alone, because until the
unmerge returns them the merged contact's identities — and so its endpoints —
are the survivor's. An unmerge whose moved identities have all moved on since
is refused with `CONTACT_CHANGED`: there would be no contact to restore. After
a DeepCRM write-through the local unmerge commits first, then `crm_unmerge` is
asked, and the links are restored in a second transaction only when DeepCRM
restored its records; a DeepCRM failure keeps them merged and answers
`recordLink.reason = 'crm_failed'`. The response's `recordLink` says
`restored`, `none`, or `not_restored` with `survivor_link_changed`,
`hubspot_merged`, `crm_conflicts` or `crm_failed`.

## 8. Split

`POST /api/comms/contacts/:id/identities/:identityId/split` moves one identity
to a new contact in the same team. Refused with 409 `CONTACT_LAST_IDENTITY`
when it is the contact's only identity. Record links stay with the original
contact. Open suggestions whose evidence named that identity are re-evaluated
by the local rule only (Instagram handle); CRM evidence is re-evaluated when
the new contact is next opened. Activity `identity_moved` on both contacts.
This is the "Unlink" the brief asked for, named **Move to a new contact** on
screen because unlinking an identity from a person leaves it needing a home.

**As built:** the moved identity is re-evaluated by both local rules — Instagram
handle and exact name — and never against the contact it just left, whose pair
the person has just separated. Its `judgedAt` is cleared, since its contact's
pairs are new questions.

## 9. Idempotency

| Repeat | Result |
| --- | --- |
| Merge M into S when M already redirects to S | 409 `CONTACT_MERGED` with `survivorId = S`; the client treats it as done |
| Merge M into S when M redirects elsewhere | 409 `CONTACT_MERGED` with that survivor; the dialog reloads |
| Two concurrent merges of one pair | One wins the revision guard; the other gets 409 and reloads |
| Retry CRM when `crmState` is `done` | 200 with the stored state; no second provider call |
| Unmerge twice | 409 `MERGE_ALREADY_UNMERGED` |
