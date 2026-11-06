# Identity model

The original whole-contact CRM link in §4 below is retained as history and for
legacy data. New person and business pairing is per observed identity; see
[Clients identity assignment](../../2026-10-15-clients-identity-assignment.md).

## 1. A channel identity

A channel identity is the provider-stable key under which one person reached
one endpoint, plus the label the provider attached to it. The key is a fact the
transport supplies; Nessie never derives it from message content.

| Provider | `providerScope` | `senderKey` | `senderLabel` | Stability |
| --- | --- | --- | --- | --- |
| `email` | `''` | The address, normalised by `normalizeAddress` (`packages/agent-mail/src/address.ts:108-115`): the angle-bracket part when present, trimmed, lower-cased, refused when it has no `@` or contains whitespace. No plus-tag or dot stripping: those equate distinct mailboxes. | The display-name part of `From`, when present | Global |
| `sms` | `''` | A valid E.164 sender number with leading `+` | None unless the provider supplies a sender name later | Global |
| `whatsapp` | `''` | `wa_id` as E.164 with a leading `+` (Meta supplies digits without it) | The profile name Meta supplies with the message | Global: the same number reaching two business numbers is one identity |
| `whatsapp` (username-only) | `CommsEndpoint.externalAccountId` | Exact business-scoped ID, including country prefix and optional `ENT` segment | Provider-supplied profile name, when available | Scoped to the connected channel account; never matched to a phone by extracting digits |
| `instagram` | `CommsEndpoint.externalAccountId` (`schema.prisma:10931`), the Instagram professional account | The Instagram-scoped user id (IGSID) | The username the adapter fetched, lower-cased, stored separately as `handle` | Scoped: a person messaging two Instagram accounts has two IGSIDs |
| `facebook` | The page id | The page-scoped user id (PSID) | The profile name | Scoped per page |

`CommsEndpointProvider` now includes all five rows above. Private Facebook
messages and SMS streams resolve identities at intake. Public Meta comments
remain trigger data outside Clients contact and conversation views; their
author IDs are not yet contact identities.

`senderLabel` is the sender name the provider reported, latest seen. It is
persisted because the user authorised name evidence
([suggestions](suggestions.md) §1.1, §6): it is identity data as the channel
presented it — the same class of fact as `CommsMessage.authorLabel`
(`schema.prisma:11058`) — not a profile. Nessie never edits it, never shows
it over a linked record's name (§3), and never writes it to the CRM.
`nameKey` is its folded form for exact equality, computed by the one function
in `packages/team-admin/src/comms-contact-names.ts`.

Because Instagram and Facebook ids are scoped per business account, two
identities of the same person on two brands can never be matched by id. The
only structural bridge Instagram supplies is the username, which is why
`handle` is stored and why [suggestions](suggestions.md) §1 lists it as
evidence rather than as a key.

**As built:** an Instagram identity's `senderLabel` is the profile name the
adapter supplies, else its username; the username, lower-cased, is `handle`.
Without a profile name the username is therefore also the name the exact pass
compares, beside the `instagram_handle` evidence.

## 2. Where identities come from

Every stream is created in one place today, the shared-mailbox intake
(`packages/team-admin/src/comms-mailbox-sync.ts:198-227`). It derives
`customerAddress` from the first inbound `from`, falls back to the first `to`
that is not the endpoint, and writes `'Unknown sender'` when neither exists
(`:208-214`). A message's `from` is a free string, `"Name <addr>"` or a bare
address (`packages/team-admin/src/connected-mail.ts:222`).

The intake gains one call inside the same transaction, under the endpoint
advisory lock it already holds (`:178-179`):

```ts
// packages/team-admin/src/comms-contact-identity.ts
export type SenderFacts =
  | { provider: 'email'; from: string | null }
  | { provider: 'sms'; number: string }
  | { provider: 'whatsapp'; waId: string; profileName: string | null }
  | { provider: 'instagram'; igsid: string; username: string | null; profileName: string | null }
  | { provider: 'facebook'; psid: string; profileName: string | null }

/** Returns the identity, creating it and its contact on first sight; null when the facts carry no key. */
export const resolveContactIdentity = (
  tx: Prisma.TransactionClient,
  endpoint: { id: string; organizationId: string; teamId: string; externalAccountId: string },
  facts: SenderFacts,
  seenAt: Date,
): Promise<{ id: string; contactId: string; created: boolean } | null>
```

- `email`: `normalizeAddress(from)`; null when it refuses. The display-name
  part becomes `senderLabel`.
- `whatsapp`: validate a numeric `waId` before adding `+`; preserve a business-scoped ID verbatim under the channel account scope. Never strip letters to manufacture a telephone identity. `profileName` becomes `senderLabel`.
- `instagram`: `igsid` as given; `username` lower-cased into `handle`.
- On a hit it updates `lastSeenAt` and, when the provider sent a label, `senderLabel`, `nameKey` and `handle` (the newest label wins; it is a transport fact, not a profile).
- On a miss it creates the identity and a new `CommsContact` in the endpoint's team.
- When the label changed or is new, it claims the name-embedding projection
  and enqueues its job in the same transaction ([suggestions](suggestions.md)
  §6.2), carrying the sync's origin when the sync has one (§6.3 there).

The stream row then carries `identityId`. Future WhatsApp and Instagram
adapters call the same function with their facts at stream creation; there is
no second capture path. A stream whose facts carry no key keeps `identityId`
null and its conversation renders as "Unknown sender", as today.

After the transaction commits, the intake calls
`evaluateSuggestionsForIdentity` ([suggestions](suggestions.md) §2) for a
newly created identity only.

**As built:** `resolveContactIdentity` takes a fifth argument, `names`: the
caller's embedding model and the sync's origin. The API's manual sync passes
both; the worker's sweep-driven sync passes neither, so its claim names no
model and the worker embeds with its own deployment model (and, on a signing
deployment, skips it until a viewer's read claims it again — suggestions.md
§6.2). An email label is the display part of `"Name" <address>` with one pair
of surrounding quotes removed, and a bare address carries none; a sighting
older than `lastSeenAt` never replaces the name. The intake returns the
identities it created: the local evidence (§1 of suggestions) runs for every
created **and relabelled** identity once its thread's transaction commits, and
the manual-sync route then evaluates HubSpot evidence for the created ones.

## 3. The contact

A contact groups the identities of one person inside one Clients team. It has
no name, company, lifecycle, email or phone column. What a screen shows as the
contact's name is computed at read time, in this order:

1. the linked record's `displayName`, read live through the facade and held in
   the bounded 60-second per-authority cache [dashboard](../dashboard.md) §5
   introduces for lifecycle;
2. else the `senderLabel` of the most recently seen identity;
3. else that identity's `senderKey` (an address, a number, an IGSID).

The generated avatar's seed is the contact id
([dashboard](../dashboard.md) §6). A conversation whose stream has no identity
seeds with the raw `customerAddress`, as today.
A contact's picture is the network profile picture of its newest identity
whose stream has one: Facebook and Instagram streams keep the picture their
profile lookup stored (`CommsStream.customerPictureAttachmentId`, beside
`customerDisplayName`), because the lookup is per stream and Meta intake
creates no identity yet. It is a provider fact like `senderLabel`, never a
profile Nessie edits; email and SMS identities have none.

A conversation's contact is derived, never stored on the conversation:
`conversation.streams[0].stream.identity.contactId`. All streams of one
conversation belong to one contact; the stream-linking operation the
[architecture](../architecture.md) §2 describes ("a conversation may link
several streams for the same verified customer") enforces it when it is built.
Today every conversation has exactly one stream (`comms-mailbox-sync.ts:216-222`).

**As built:** the Inbox list, the conversation detail and the Dashboard queue
all name a conversation's contact this way, the record's name read through
the reader of `api/src/services/comms/contacts/record-reader.ts`: a bounded
map per authority, viewer and record, sixty seconds, living in each route
factory's closure. A failed or restricted read falls back to the channel's
name. The conversation detail also carries the full `contact` summary and, as
the customer panel's read, evaluates the contact's CRM evidence (suggestions
§2).

## 4. The record link replaces the per-conversation link

`CommsCustomerLink` ties a conversation to a record
(`schema.prisma:11122-11139`) and the chooser writes it with `canAssign`
standing (`api/src/routes/comms/customer-links.ts:74-76`). That anchor is
wrong for the plan's own rules: the [architecture](../architecture.md) §4
verification levels tie evidence to the exact receiving endpoint, and one
person's ten conversations should not need ten links. The link moves to the
contact:

- one active link per (contact, authority): a person is one record in one CRM
  scope. A second link to the same authority replaces the first and records it
  in `CommsActivity`;
- the conversation-level routes `GET|POST /api/comms/conversations/:id/customer-links`
  are retired, not forwarded ([api](api.md) §7);
- `verification` is not carried on the link. The [architecture](../architecture.md)
  §4 levels are: *Suggested* = an open `link` suggestion row, *Linked* = an
  active record link on the contact, *Verified* = per-identity evidence the
  verifier slice adds to `CommsContactIdentity` later. Nothing is reserved
  for it now.

## 5. Prisma

```prisma
// Nessie's grouping of one person's channel identities inside one Clients
// team. It carries no profile: the linked record, read live, is the person.
model CommsContact {
  id             String   @id @default(uuid()) @db.Uuid
  organizationId String   @map("organization_id") @db.Uuid
  teamId         String   @map("team_id") @db.Uuid
  mergedIntoId   String?  @map("merged_into_id") @db.Uuid
  revision       Int      @default(1)
  createdAt      DateTime @default(now()) @map("created_at")
  updatedAt      DateTime @updatedAt @map("updated_at")

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  team         Team         @relation(fields: [teamId], references: [id], onDelete: Cascade)
  mergedInto   CommsContact? @relation("CommsContactMergedInto", fields: [mergedIntoId], references: [id], onDelete: Restrict)
  mergedFrom   CommsContact[] @relation("CommsContactMergedInto")
  identities   CommsContactIdentity[]
  recordLinks  CommsContactRecordLink[]
  suggestions  CommsContactSuggestion[] @relation("CommsContactSuggestionContact")
  otherSuggestions CommsContactSuggestion[] @relation("CommsContactSuggestionOther")
  mergesAsSurvivor CommsContactMerge[] @relation("CommsContactMergeSurvivor")
  mergesAsMerged   CommsContactMerge[] @relation("CommsContactMergeMerged")
  activities   CommsActivity[]

  @@index([organizationId, teamId, mergedIntoId])
  @@map("comms_contacts")
}

model CommsContactIdentity {
  id             String                @id @default(uuid()) @db.Uuid
  organizationId String                @map("organization_id") @db.Uuid
  teamId         String                @map("team_id") @db.Uuid
  contactId      String                @map("contact_id") @db.Uuid
  provider       CommsEndpointProvider
  providerScope  String                @default("") @map("provider_scope")
  senderKey      String                @map("sender_key")
  senderLabel    String?               @map("sender_label")
  nameKey        String?               @map("name_key")      // folded senderLabel, suggestions.md §1.1
  handle         String?               // instagram username, lower-cased
  firstSeenAt    DateTime              @map("first_seen_at")
  lastSeenAt     DateTime              @map("last_seen_at")
  judgedAt       DateTime?             @map("judged_at")     // shortlist walked, suggestions.md §6.4
  createdAt      DateTime              @default(now()) @map("created_at")

  contact CommsContact @relation(fields: [contactId], references: [id], onDelete: Restrict)
  streams CommsStream[]
  nameEmbedding CommsContactNameEmbedding?

  @@unique([organizationId, teamId, provider, providerScope, senderKey])
  @@index([contactId])
  @@index([organizationId, teamId, provider, handle])
  @@index([organizationId, teamId, nameKey])
  @@map("comms_contact_identities")
}

// A projection of senderLabel for the model-judged shortlist; never an
// authority. Same contract as task_embeddings (schema.prisma:5914-5930).
model CommsContactNameEmbedding {
  id             String                @id @default(uuid()) @db.Uuid
  identityId     String                @unique @map("identity_id") @db.Uuid
  contentHash    String                @map("content_hash")
  embedding      Unsupported("vector")?
  embeddingModel String?               @map("embedding_model")
  dims           Int?
  status         String                @default("pending")   // pending | indexed | failed | skipped
  lastError      String?               @map("last_error")
  createdAt      DateTime              @default(now()) @map("created_at")
  updatedAt      DateTime              @updatedAt @map("updated_at")

  identity CommsContactIdentity @relation(fields: [identityId], references: [id], onDelete: Cascade)

  @@index([embeddingModel, dims])
  @@index([status])
  @@map("comms_contact_name_embeddings")
}

model CommsContactRecordLink {
  id               String        @id @default(uuid()) @db.Uuid
  contactId        String        @map("contact_id") @db.Uuid
  authorityId      String        @map("authority_id") @db.Uuid
  recordType       String        @map("record_type")
  providerRecordId String        @map("provider_record_id")
  source           CommsRecordLinkSource
  linkedByUserId   String?       @map("linked_by_user_id") @db.Uuid
  linkedAt         DateTime      @default(now()) @map("linked_at")
  revokedAt        DateTime?     @map("revoked_at")
  revokedReason    String?       @map("revoked_reason")

  contact   CommsContact     @relation(fields: [contactId], references: [id], onDelete: Cascade)
  authority CommsCrmAuthority @relation(fields: [authorityId], references: [id], onDelete: Restrict)

  // One active link per contact and authority; revoked rows keep history.
  @@unique([contactId, authorityId, revokedAt])
  @@index([authorityId, providerRecordId])
  @@map("comms_contact_record_links")
}

enum CommsRecordLinkSource {
  manual      // chosen in the link dialog
  suggestion  // accepted from a link suggestion
  merge       // carried over by a merge
  migrated    // from a CommsCustomerLink row
}
```

Postgres treats NULLs as distinct in a unique index, so
`@@unique([contactId, authorityId, revokedAt])` allows many revoked rows and
exactly one row with `revokedAt IS NULL`. The migration adds a partial index
in SQL to make that explicit:

```sql
CREATE UNIQUE INDEX comms_contact_record_links_active
  ON comms_contact_record_links (contact_id, authority_id) WHERE revoked_at IS NULL;
```

The embedding column and its index are declared in SQL, as
`20260923090000_task_embedding_projection` does:

```sql
ALTER TABLE comms_contact_name_embeddings ALTER COLUMN embedding TYPE vector(1024);
CREATE INDEX comms_contact_name_embeddings_vector_hnsw_idx
  ON comms_contact_name_embeddings USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;
```

The width is `EMBEDDING_DIMENSIONS`; the migration states the number once
because SQL cannot import the constant, and a width change re-types this
column with the other five ([embeddings](../../../standards/embeddings.md)).
The shortlist query filters by team through the identity join after the
index scan; at Clients volumes that post-filter is acceptable and is noted in
the standard.

Stream and activity gain one column each:

```prisma
model CommsStream {
  // …existing columns (schema.prisma:10985-11003)
  identityId String? @map("identity_id") @db.Uuid
  identity   CommsContactIdentity? @relation(fields: [identityId], references: [id], onDelete: Restrict)
  @@index([identityId])
}

model CommsActivity {
  // …existing columns (schema.prisma:11077-11095)
  contactId String? @map("contact_id") @db.Uuid
  contact   CommsContact? @relation(fields: [contactId], references: [id], onDelete: Cascade)
  @@index([contactId, createdAt])
}
```

`CommsActivityKind` (`schema.prisma:10903-10913`) gains
`contact_record_linked`, `contact_record_unlinked`, `contact_merged`,
`contact_unmerged`, `identity_moved`, `suggestion_dismissed`,
`suggestion_reopened`. The suggestion and merge tables are in
[suggestions](suggestions.md) §3 and [merge](merge.md) §5.

`CommsCrmAuthority` gains `phoneAttribute String? @map("phone_attribute")`
beside `emailAttribute` (`schema.prisma:11110`), set in the DeepCRM mapping
form on `/comms/crm-settings`. Without it DeepCRM phone evidence is not
evaluated; the settings page says so beside the field.

`CommsCustomerLink` and `CommsCustomerVerification` are dropped after the
backfill below.

**As built:** the identity and the judgement carry `organization` (and the
identity `team`) relations with `ON DELETE CASCADE`, so an organisation or team
delete takes them too. The four references that must never dangle but that
such a delete removes from both ends — identity to contact, stream to identity,
a merged contact to its survivor, a record link to its authority — are
`NO ACTION` and declared `DEFERRABLE INITIALLY DEFERRED` in the migration
rather than `RESTRICT`: checked at commit, once the delete's cascades have run,
because a `RESTRICT` (or an immediate `NO ACTION`) refused the organisation's
own delete depending on the order Postgres ran its cascades in.
`CommsActivity.actorUserId` is nullable — the migration's record of a link it
could not carry has no person behind it — and the activity scope check now
admits a row that names only a contact.

## 6. Migration and backfill

One migration, `api/prisma/migrations/<ts>_comms_contact_identities`, in
this order, all in SQL so deploy is one step
([build and release](../../../standards/build-and-release.md) keeps migrations
immutable):

1. Create the enums and tables above; add `comms_streams.identity_id`,
   `comms_activities.contact_id`, `comms_crm_authorities.phone_attribute`.
2. Backfill email identities from existing streams. The normalisation mirrors
   `normalizeAddress` exactly:

   ```sql
   WITH parsed AS (
     SELECT s.id AS stream_id, e.organization_id, e.team_id, e.id AS endpoint_id,
       lower(btrim(coalesce(substring(s.customer_address from '<([^>]+)>'), s.customer_address))) AS key,
       nullif(btrim(regexp_replace(s.customer_address, '<[^>]*>', '')), '') AS label,
       s.created_at
     FROM comms_streams s JOIN comms_endpoints e ON e.id = s.endpoint_id
     WHERE e.provider = 'email'
   )
   -- rows whose key has no '@' or contains whitespace are skipped (identity_id stays NULL)
   ```

   For each distinct (organization, team, key) insert one contact and one
   identity (`first_seen_at` = min stream `created_at`, `last_seen_at` = max
   `updated_at`, `sender_label` = the label of the newest stream that had
   one), then set `identity_id` on the streams. `name_key` stays null here:
   the fold is defined once in TypeScript, so the first-boot pass below
   computes it rather than a second SQL spelling.
3. Migrate `comms_customer_links` with `revoked_at IS NULL`: resolve
   conversation → stream → identity → contact; insert a
   `comms_contact_record_links` row with `source = 'migrated'`. When one
   contact would receive two different records for one authority, keep the
   newest `linked_at` and write a `CommsActivity` of kind
   `contact_record_unlinked` on that contact with
   `detail: { reason: 'migration_conflict', providerRecordId }` so a person
   can see what was dropped. Links whose conversation has no identity are
   written to the activity log the same way and not migrated.
4. Drop `comms_customer_links` and the `CommsCustomerVerification` type.

A one-off pass the API runs on first boot after the migration, per team:
`backfillContactNames` (sets `name_key`, claims every name embedding) and then
`evaluateSuggestionsForTeam` ([suggestions](suggestions.md) §2, "backfill").
The judge jobs it would need run only on a deployment that does not sign
Ledger calls; on a signing deployment they wait for a viewer's read
([suggestions](suggestions.md) §6.3). No cron is added.

**As built:** `CommsActivityKind` is recreated with its new values rather than
extended with `ADD VALUE`, because step 3 writes one of them and an added value
cannot be used in the transaction that added it. A conflict's activity also
carries `authorityId` and `keptProviderRecordId`; a link whose conversation
reached no identity is recorded on that conversation with
`reason: 'migration_no_identity'`. Dropping `comms_customer_links` lists the
migration in `api/prisma/deploy-incompatible-migrations.json`. The one-off pass
runs in the post-migrate reconcile job (`api/src/db/reconcile-cli.ts`,
`reconcileCommsContacts`): it folds names, claims their projections with no
model and no origin, and evaluates only the teams whose names it just folded —
local evidence, plus HubSpot's under the team token when the reconcile CLI has
its CRM reader (the local-mode boot's reconcile evaluates local evidence only).
A later reconcile folds nothing and so evaluates nothing again.

## 7. What a screen may read

| Fact | Source | Cached |
| --- | --- | --- |
| Identities, sender names, handles, seen times | Local tables | — |
| Name, company, lifecycle, email, phone of a linked contact | Live facade read under the viewer | 60 s per authority, bounded map, never an authorization input ([live entitlement readers](../../../standards/team-model/uoa-reads.md#live-entitlement-readers)) |
| Open conversations count | `GET /api/comms/conversations/counts` where-builder ([dashboard](../dashboard.md) §5) with `contactId` | — |

A CRM outage leaves the local columns intact and renders the CRM columns as
"Unavailable"; it never widens what a viewer may see
([architecture](../architecture.md) §2, last paragraph on outages).
