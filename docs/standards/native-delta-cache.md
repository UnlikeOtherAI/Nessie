# Native Mobile Persistent Cache & Delta Sync (`nd1`)

All non-admin data in the native iOS and Android apps is persisted locally in a scoped disk cache and refreshed with delta updates rather than re-fetching full payloads on every visit or live update. Web browsers and Tauri Desktop are unaffected — the server delta protocol is strictly opt-in via `X-Nessie-Native-Delta: 1`.

## Scope & Exclusions

The native delta cache applies to every non-admin native surface: Channels, Messages/Threads, Unread/Threads/Alert Summary/Favorites, Agents, Projects, Boards, Tasks/Comments/Checklists, Knowledge Docs (`POST /api/v1/knowledge/search`), Team Tables (`POST /api/v1/tables/:id/query`), Dashboards, Clients (Inbox, Contacts, Contact Lists, Outbox, Calendar), Family, and non-secret Dev views (`dev/work`, `dev/machines`).

The following are **strictly excluded** from all persistent caching, in-memory delta caching, and Postgres delta snapshots (enforced identically in `api/src/lib/native-delta/policy.ts`, iOS `NativeDeltaPolicy`, and Android `NativeDeltaPolicy`, including percent-encoding traversal/obfuscation guards). The one store beside this cache is Dev's own `DevSnapshots`: it keeps the T3 sessions a person opened, sealed per person, as [dev-section.md](dev-section.md) describes. It never passes through the delta cache:

- **Admin & operator surfaces**: Any `/admin/*` native route (`isAdminPage` / `usesAdminScreen`), `/api/admin/*`, `/api/v1/admin/*`, `/api/v1/billing*`, `/api/v1/billing-platform*`, `/api/v1/ops/*`, `/api/v1/platform/*`, `/api/v1/audit-log*`, `/api/v1/workflows/audit-log*`, `/api/v1/workflows/approvals*`, `/api/v1/ledger/*`, `/api/v1/usage*`, `/api/v1/safeguarding*`, `/api/v1/identity/safeguarding*`, `/api/v1/supervision*`, `/api/v1/identity/supervision*`, `/api/v1/identity/people/:id/supervision*`, `/api/v1/identity/channels/:id/supervision*`, `/api/v1/integrations/admin*`, `/api/v1/comms/sms-administration*`.
- **Finance**: `/api/v1/finance/*` and `/finance/*` (preserves the 30-second live lease, `.privacySensitive()`, and background wipe invariants in [finance-native.md](../testing/finance-native.md)).
- **Auth, Health, Binary & Live Streams**: `/api/auth/*`, `/api/health/*`, `/api/attachments/*`, `/attachments/*/download|file|content|raw|thumbnail|preview|stream`, `*/stream`, `*/events`, `*/live`, `/api/v1/messaging/activity`, `*/avatar`, `*/download`, `*/thumbnail`, `*/export`. JSON attachment list routes remain cacheable.
- **Connected Mail, Alerts List & External Connectors**: `/api/v1/messaging/alerts` (exact list path — live UOA invitation labels; `/alerts/summary` stays eligible), `/api/v1/comms/mail/*`, `/api/v1/comms/gmail/*`, `/api/v1/gmail/*`, `/api/v1/comms/google/*`, `/api/v1/comms/mailbox*`, `/api/v1/comms/agent-email*`, `/api/v1/comms/agents/*/mailbox*`, `/api/v1/identity/accounts/*/mail-sync*`, `/api/v1/identity/accounts/*/mail-automation*`, `/api/v1/comms/connections*`, `/api/v1/comms/whatsapp/*`, `/api/v1/comms/meta/connect*`, `/api/v1/comms/meta/status*`, `/api/v1/comms/providers*`, `/api/v1/comms/import-sources*`, `/api/v1/comms/customer-imports*`, `/api/v1/integrations/deeptest/*`.
- **Secrets, Capability Tokens, Shared Boards, Recovery & Ephemeral Dev Streams**: `*/public-link`, `*/call`, `/api/v1/workflows/secrets*`, `/api/v1/integrations/mcp/agent-access*`, `/api/v1/integrations/mcp/instances/*/credentials*`, `/api/v1/mcp/agent-access*`, `/api/v1/tasks/shared-boards*`, `/api/v1/tasks/shared*`, `/api/v1/comms/crm/**/relations/pending`, `/api/v1/executors/browser-sessions/*/screenshot`, `/api/v1/executors/*/coding-sessions*`, `/api/v1/executors/*/t3-sessions*`, `/api/v1/executors/dev/machines/t3-sessions*`, `*/t3-connect*`, `/api/v1/executors/t3/execution*`, `/api/v1/executors/executor-sessions*`, `/api/v1/executors/*/monitor*`, `/api/v1/executors/dev/work/*` (a ticket's builds carry `stop.proof`; the `dev/work` list stays eligible), `/api/v1/executors/*/access`, `/api/v1/executors/*/pairing-pending`, `/api/v1/executors/dev/builds*`, `/api/v1/dev/builds*`, `/api/executor-pairing*`, `/api/v1/executors/t3/environments*`, `/api/v1/t3/environments*`, `/draft-approval`, `/approvals/*/draft`, `/triggers/*/evidence`.
- **Search and incremental queries** exclude messaging search, channel message search, `?updatedSince=`, `?afterSeq=`, and `/log?before=` or `?after=`. Requests from older clients for the retired global `/api/v1/messaging/messages/search` route and its subpaths also stay out of the cache.

## HTTP Delta Protocol (`nd1`)

1. **Request**: Native clients send `X-Nessie-Native-Delta: 1` on eligible `GET`, `POST /api/v1/tables/:id/query`, and `POST /api/v1/knowledge/search` requests, plus `If-None-Match: W/"nd1-<sha256>"` and `X-Nessie-Delta-Base: <snapshotId>` when a cached entry exists for the active `(origin, userId, organizationId, teamId)` scope.
2. **Server (`api/src/lib/native-delta/hook.ts`)**: Runs in `onSend` *after* all live authentication, selected-team, and disclosure checks return `200` JSON (skipping `x-nessie-build-evidence` requests and payloads exceeding `MAX_SNAPSHOT_BYTES` before `JSON.parse`). Appends `X-Nessie-Native-Delta, X-Nessie-Delta-Base` to any existing `Vary` header (preserving `Origin`).
   - **Unchanged**: Returns `304 Not Modified` with `null` body for `GET`, or `200` with `{"$d":"nm"}` and `X-Nessie-Delta-Mode: not-modified` for cacheable `POST` routes (RFC 9110 safe).
   - **Changed (`patch`)**: Loads the caller's encrypted, gzipped Postgres snapshot (`native_delta_snapshots`, scoped by `scopeHash` + `requestHash` with `(scopeHash, requestHash, contentHash)` deduplication and a per-scope 500-row cap, 24h TTL, `encryptionKeyRing` purpose `native.delta.snapshot`), computes a minimal structural diff (`diffJson`), and sends it with `X-Nessie-Delta-Mode: patch`, `X-Nessie-Delta-Base-Hash`, and `X-Nessie-Delta-Hash` whenever smaller than 85% of the full payload.
   - **Full**: Sends the full response with `X-Nessie-Delta-Mode: full`, `ETag`, `X-Nessie-Delta-Hash`, and `X-Nessie-Delta-Base`.
3. **Wire Format**:
   - Object patch: `{ "$d": "o", "s"?: { ... }, "r"?: string[] }`
   - Keyed array patch: `{ "$d": "a", "k": <keyField>, "u"?: { ... }, "a"?: [...], "r"?: [...], "o"?: [...] }` (keyed by `id`, `userId`, `channelId`, `projectId`, `rootMessageId`, `linkId`, `recordId`, `taskId`, `requestId`, `agentId`, `key`, `value`, `teamId`, or `date`)
   - Value escape: `{ "$d": "v", "v": <value> }` when a literal object contains `"$d"`.
4. **Canonical Hashing & Self-Healing**: TypeScript, Swift (`NativeDeltaCodec.swift`), and Kotlin (`NativeDeltaCodec.kt`) implement the exact same RFC 8785-aligned canonical JSON & SHA-256 algorithm (including lone-surrogate U+FFFD parity, `__proto__`-safe maps, verified against `mobile/test/fixtures/native-delta-vectors.json`). Clients verify `X-Nessie-Delta-Base-Hash` before patching and `X-Nessie-Delta-Hash` after patching; any mismatch evicts the local entry and retries once without validators for a clean `full` response.

## Scrolled-View Thread Message Delta Sync

Thread transcripts persist their latest page to disk for instant cold-start hydration and sync edits/deletes/reactions/replies/attachments/disclosure changes across all currently scrolled pages without re-downloading unchanged history:

- `messages.updated_at` (indexed concurrently on `(thread_id, updated_at)`) is bumped atomically via `clock_timestamp()` on message edits, soft-deletes, `BEFORE UPDATE` trigger (`messages_bump_updated_at`), reply bookkeeping (`applyReplyBookkeeping`), reply soft-deletes (parent root touched), and Postgres triggers (`public.touch_message_updated_at()`) on `message_reactions`, `disclosure_grants` (`WHEN (pg_trigger_depth() = 0)` so editing a shared message never triggers nested self-update SQLSTATE `27000`), and `attachments` (`INSERT`, `DELETE`, and `UPDATE OF message_id` touching both old and new message IDs). The archived-project guard on `messages` permits `updated_at`-only metadata touches so revoking shares in archived projects continues to work.
- `GET /api/v1/messaging/threads/:threadId/messages` emits `X-Nessie-Sync-At` from Postgres `clock_timestamp()` (out of the JSON body so `ETag` stays deterministic) and accepts `updatedSince` (with a 60-second inclusive overlap) + `fromCreatedAt` (bounding the delta to the viewer's scrolled window plus new messages). Delta queries also re-project any restricted `basisScopes` messages in the loaded window so expired grants, revoked standing scope grants, or lost source memberships are reflected immediately.
- Native transcripts (`ChatTranscriptStore.swift`, `ConversationTranscriptDelta.kt`) merge delta rows in place by `id`, replace rows cleanly with the server's cursor on `hasMore == true` delta overflow, run non-blocking disk hydration on background queues, and recompute the persisted `latestSlice` cursor from the slice's oldest row so "Earlier messages" never skips history after restart.

## Security & Cache Lifecycle

- **Storage isolation & epoch fencing**: Disk entries live under `<Caches|noBackupFilesDir>/nessie-read-cache-v1/<sha256(origin|userId|organizationId|teamId)>/` (iOS: excluded from backup, `completeFileProtectionUntilFirstUserAuthentication`; Android: `noBackupFilesDir` with startup root resolution before wipe, atomic temp+rename, 32 MiB RAM byte budget, startup 7-day sweep & orphan `.tmp` cleanup). Cache writes and disk loads are fenced by a monotonic cache `epoch` so in-flight reads cannot repopulate entries after sign-out or revocation, and `304` `touch` verifies exact validator match before refreshing metadata.
- **Access revocation**: `403`, `404`, and `410` evict the entry and its resource subtree (projects, boards, tasks, spaces, pages, tables, dashboards, channels, threads, conversations, contacts, contact lists, outbox, dev machines) from RAM and disk even on non-cacheable incremental URLs, and clear painted views.
- **Auth renewal**: Initial `401` retires in-memory freshness only so routine token refresh preserves disk deltas; terminal renewal failure wipes the failed scope on disk (`retireScope`), also when the newer bearer is refused too; sign-out wipes all scopes (`clearAllDisk`).
- **Whose reads stay (`keepReads`)**: Before a screen may read, the app core names the only scopes the device may hold: the open team and the person's other teams (`heldTeams` in `mobile/src/core/session/teams.ts`), or none when nobody is signed in. Native removes every other scope from memory and disk and refuses to read or store one (`keepOnly`). The core asks on each cold start, team or account switch and change of the person's teams, so another account's reads and those of a lost team go, and a new install over an older Keychain starts empty. A person's own other teams stay cached across a switch. The WebView build never calls it and keeps wiping by scope.
- **One scope string**: iOS builds it in `ChatReadCache.scope`, Android in `ReadScopes.of`. Do not join it by hand.
- **Pre-write freshness**: Non-GET writes (excluding read-only `POST /tables/:id/query` and `POST /knowledge/search`) invalidate short-window freshness *before* and *after* sending so `409` conflict recovery and post-mutation reads always observe fresh server state.
- **Knowledge `If-Match`**: Document saves send the integer revision (`"<revision>"`), never the `W/"nd1-..."` ETag.

## What Else A Person Leaves On The Phone

Drafts, receipts, waiting uploads, orders and shortlists outlive the read cache, and leave with their person:

- **One owner**: `PersonStore.swift` and `PersonStore.kt`. A file stands on a shelf inside its person's folder
  (`NessiePeople/<sha256(user)>/<shelf>` on iOS, `noBackupFilesDir/people/<sha256(user)>/<shelf>` on Android). A
  preference has the person's id in its key. Both are kept out of backups or hold no content.
- **When**: `mobile/src/core/services/people.ts` compares the people it has seen with the accounts of the device. Someone
  who signed out, was refused for good or was removed is forgotten, also when that happened while the app was closed. The
  other accounts keep theirs. Once nobody is left, the dictation history and the paired computer go too.
- **Late writes**: a store that is still open for a person who left throws `PersonLeft`. It opens again when they sign in.
- **Earlier versions** kept some files without a name. The first person to open one takes it over. Whatever is still
  without a name goes at the first sign-out of anybody.
- **The list**: `pnpm lint:person-stores` finds each place that opens lasting storage and fails when one is not listed in
  `scripts/lint-person-stores.mjs` with how it is emptied. A choice about how the device shows things (a sort order, a
  column width) may stay, and the list says so.

## Verification

- Shared cross-language golden vectors: [native-delta-vectors.json](../../mobile/test/fixtures/native-delta-vectors.json)
- API codec & policy: `api/test/native-delta-codec.test.ts`
- API HTTP `nd1` Postgres DB suite (16 non-admin domains, edits, `POST /tables/:id/query`, exclusions, tenant isolation): `api/test/native-delta-db.test.ts`
- API scrolled thread delta & Postgres triggers: `api/test/thread-delta-db.test.ts`
- iOS Swift suites: `mobile/test/chat-read-cache/main.swift`, `mobile/test/native-delta/run.py` (invoked by `mobile/test/ios-logic.mjs`)
- Android JUnit suites: `NativeDeltaCodecTest.kt`, `NativeReadCacheTest.kt`, `ConversationTranscriptDeltaTest.kt`, `PageReadCacheTest.kt`
