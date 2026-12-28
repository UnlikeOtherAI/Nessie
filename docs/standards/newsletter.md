# Newsletter

**Scope:** Campaigns, recipients, Puck builder, renderer, mobile canvas, fonts, assets, designs, SMTP sending, tracking, suppressions, follow-up wakes, agent/MCP tools (`packages/schemas/src/newsletter*.ts`, `Newsletter*`, `worker/src/control/newsletter/`, `api/src/routes/comms/newsletter*.ts`).
**Gate:** `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:newsletter` · `test:newsletter-overlap --filter=@nessie/worker --concurrency=1` · `test:newsletter-mcp --filter=@nessie/api` · `test:newsletter-embed --filter=@nessie/api` · `pnpm --filter @nessie/admin test:e2e:newsletter`

## Words

|Term|Meaning|
|---|---|
|Campaign|One email to one list: `draft` → (`scheduled` →) `sending` → `sent`. Sent is immutable; draft is editable/deletable.|
|Recipient|Delivery record per person per campaign (not a contact).|
|Resend|New campaign (`resendOfId`) targeting missed recipients: joined since, unopened, or both.|
|Follow-up agent|Effective agent: campaign → list → team default (`newsletterEffectiveAgent`).|
|Open rate|Unique opens divided by deliveries (sent minus bounced). Performance ranks campaigns by this percentage, highest first.|

Performance averages each campaign’s rate with equal weight. Campaigns with no
deliveries do not contribute to the average. Delivery and unsubscribe counts are
totals for the selected period.

## The people are the CRM's

- **Results:** On the web, changing a recipient or signup search hides the old rows and their actions immediately. A different filter or campaign loads its own results. Paging within the current search keeps the rows already loaded.
- List members are CRM references ([contact lists](comms-contact-lists.md)); nothing stores a person here.
- **Audience read:** `POST …/campaigns/:id/audience` slices reads as caller until `ready`, creating `NewsletterRecipient` rows. Skips (`audienceProgress.skipped`): unreadable, no email, duplicate address, skipped address, `declined` marketing (any list), consent not `confirmed` (`notConfirmed`) on consent-required lists ([contact forms](contact-forms.md#a-list-that-requires-consent)). Workers never read CRM.
- **Binding:** `audienceProgress.byUserId` + `audienceProgress.list` (count + newest joined). Different user, changed CRM, `{ restart: true }`, or list change resets/drops it; send refuses stale/other-reader audience (`NEWSLETTER_AUDIENCE_NOT_READY`). CRM outage returns `CRM_UNAVAILABLE` (keeps progress, skips nobody).
- **Scheduled snapshot:** Audience fixed at Schedule by scheduler; later joiners belong to *Resend › joined since*. Unscheduling drops audience + schedule.
- **Records:** `NewsletterRecipient` keeps `{ authorityId, providerRecordId }`, send-day address/name, outcome; links to CRM record. `GET …/newsletter/records/:recordId` shows skips + recent campaigns.

## The email

- **Document:** `NewsletterEmailDocumentSchema` (`@puckeditor/core` `Data`): `root` style props + `content` of 31 `NEWSLETTER_BLOCK_TYPES` (8 parts: Logo, Heading, Text, Picture, Button, Social, Divider, Spacer; 3 containers; 20 elements in `newsletter-email-elements.ts`, Hero–Products). Post-v1 settings optional.
- **Containment (`newsletterSlotHolds`):** Section (band/boxed Band) sits at root, holds blocks/Cards/Columns. Columns (`equal`, `wideLeft`, `wideRight`, `thirds` w/ `middle`; ≤4 places) hold blocks/Cards; shrinking keeps dropped blocks after previous place. Card holds single blocks. Tree edits: `newsletter-email-edit.ts`.
- **Contrast:** `newsletter-email-look.ts` picks higher-contrast foregrounds (text, links, button label, footer). `auditNewsletterContrast` flags failing pairs (designs must pass; designer told of regressions).
- **Sanitization & renderer:** `sanitizeNewsletterDocument` (`@nessie/team-admin`) reduces Text `html` to `NEWSLETTER_RICH_TEXT` on every write (`http`/`https`/`mailto`/`tel` links only). `renderNewsletterHtml` / `renderNewsletterText` (`@nessie/schemas`) are sole renderers (sandboxed preview); canvas shares `NEWSLETTER_EMAIL_METRICS`.
- **Fixed footer:** Why received, *Unsubscribe from this list*, *Unsubscribe from every newsletter from {team}*, postal address (`NEWSLETTER_FOOTER_WORDS`, sender lang; non-removable). List name never shown. New admissions use campaign `fromName` (not UOA team label); unsubscribe pages keep historical rendered footer name if present, else `fromName`.
- **Concurrency:** `PUT …/campaigns/:id/content` checks `baseRevision`; mismatch returns `NEWSLETTER_CONTENT_CONFLICT`.
- **Leaving the builder:** Done and the builder’s Back action wait for the pending content save. A failure keeps the canvas open for **Try again**. A successful retry stays in the editor until the next Done. A new conflict also keeps the canvas open. Once the warning is visible, Done leaves without overwriting the other edit.

### The email on a phone

- `newsletterEmailCanvas` (`packages/schemas/src/newsletter-email-canvas.ts`) matches `newsletter-email-render.ts` metrics, contrast, phone rules (change both together).
- Offline bundle: `emailCanvas` in `mobile/modules/nessie-chat/renderers/clients-renderer.mjs` (`pnpm --filter @nessie/mobile generate:clients-renderer`). Drawn by `NessieEmailCanvas` / `NessieEmailThumbnail` (`packages/mobile-ui`).
- One canvas everywhere; `NewsletterThumbnail` memoized per version in memory (server draws none); sent campaigns use `sendContext`.
- Acts: `NewsletterBuilder` / `NewsletterTree` (`newsletter-email-edit.ts`); drag parity w/ step up/down & *Move into … above/below*. Undo coalesces same-block edits <1s apart (max 40).
- Pictures load as viewer (Documents access, stock via `assetOrigin` unauthenticated, sent via copies); missing logo shows name. Phone diffs: missing web font → fallback (Android always fallback); unchosen/missing picture → grey frame (omitted in email); linkless social icons shown (omitted in email); iOS min line height = face height; selected Text edited on plain paper.

### Fonts

- `newsletter-font-catalog.ts` generated by `node scripts/update-google-fonts.mjs` (append-only; unknown font refused). Style stores family name only; stack/fallback/stylesheet from `newsletter-fonts.ts` (bold only if available).
- Admin canvas CSP blocks external stylesheets (uses CSS stack/fallback); outbound email keeps Google stylesheet.

### Pictures

- One team Documents folder (`NewsletterSettings.picturesSpaceId` / `picturesFolderPageId`). Block stores `pictureId` or `stockId` (public admin file via `assetOrigin`, never copied).
- Setter must open folder in team Documents (`NEWSLETTER_PICTURES_FOLDER_NOT_FOUND`). `findNewsletterPictures` allows only direct `file` children whose current version is PNG/JPEG/GIF/WebP; else whole send refuses (`NEWSLETTER_PICTURE_UNAVAILABLE`, listing page IDs).
- On admission, `fileService.copy` creates `NewsletterAsset` copies (shared/file rev; new draft rev gets new copy; sent keeps its copy). Logo keyed by SHA-256; non-raster omitted (team name written).

### Designs

- `@nessie/newsletter-designs` (`packages/newsletter-designs/src/catalogue/`, lazy `NEWSLETTER_DESIGN_LOADERS`). `designEmail` applies scheme, font pair, pictures, `NewsletterSettings.brand` (trade, social pages, own pictures/place); `designMetaPatch` fills empty subject/preview. Used by store, `nessie_newsletter_design_use`, `newsletter_design_use`, `email_use_design`.
- `newsletterDesignMatches` searches name/summary across languages (accent/typo tolerant). Stock (`newsletter-stock.ts`): 12 trades × 16 places (`<trade>/<place>`).

## Sending

- **Mailbox:** Team `MailboxConnection` (SMTP; replies stay in mailbox). `listNewsletterSenders` (`GET …/newsletter/senders`) = active team mailbox caller is member of (`mailboxForActor`), plus `CommsEndpointGrant` w/ send enabled if enrolled as Clients channel (`requireCommsDispatchClaim`). Unattached personal mailbox = owner only. Checked on save + send (`NEWSLETTER_SENDER_UNAVAILABLE`). Never uses `dispatchMailboxSendAction`. New campaigns inherit last campaign's From name + usable mailbox.
- **Admission (1 tx):** Send/Schedule need complete draft (`newsletterMissingSteps`), `ready` non-empty audience, usable sender. Checks refusals before copying assets; fixes `sendContext` (lang, `fromName`, postal address, asset/logo URLs, link table), matches `contentRevision`, enqueues `newsletter.send` as `newsletter-send:<campaignId>` (Schedule enqueues nothing).
- **Authority epochs:** Admission appends immutable `NewsletterSendAuthorityEpoch` (original person's authority ref, org/team, content rev, mailbox, sender pin digest: address + ownership rev + non-secret SMTP config); never rewrites prior epochs or 654 `sendActorContext`. UOA uses live opaque admission.
- **Attempts & migrations:** Each claim appends `NewsletterSendAttempt` (epoch + recipient; new Message-IDs name attempt, historical stay valid). Workers prepare original source pre-lock & consume under tx before SMTP auth + each handoff. Migration `657` copies 654 sources verbatim only when present (missing held); `663` holds bound epochs lacking sender pin & freezes review deadlines/source pins.
- **Permission pause/resume:** Report → progress → **Resume** dialog. `POST …/campaigns/:id/resume` slices re-read pending CRM refs + exact stored delivery addresses as same person, pinning remaining set, CRM config, content rev, mailbox, prior epoch, captured person. First admission deadline bounds whole review (expiry restarts). Publish consumes access under locks, appends successor epoch, queues batch atomically; different login never adopts. Sent/bounced/failed/unknown excluded; in-flight claims finish/recover first. `GET …/campaigns/:id/send-authorization` reports state (strict response + `pauseReason` unchanged).
- **At-most-once pacing:** 20 recipients/min (`worker/src/control/newsletter/pacing.ts`). Job keys: admission `newsletter-send:<campaign>`, batch `newsletter-send:<campaign>:<minute>` (`enqueueNewsletterSend`), revival `newsletter-send:<campaign>:revive:<ten minutes>`. Claims `pending` (`FOR UPDATE SKIP LOCKED` → `sending`, `claimedAt`); writes Message-ID under claim *before* SMTP send (fences claim loss). Stale >4 min (inside 5-min queue lock): w/ Message-ID → `failed` permanently (never resent); without → `pending`. Campaign → `sent` (`completedAt`) when none waiting/held.
- **Late suppression check:** Checked at audience build + claim; newly suppressed claimed row deleted & `recipientCount` decremented (excluded from sent/failed/delivered and `audienceProgress`).
- **Pauses & sweeps:** `pausedUntil` (DB clock) + resume job written together; early jobs throw `QueueRetryAfterError`. `providerLimit`/conn failure waits `clamp(2 × sinceLastAccepted, 5m, 6h)`; `senderUnavailable` rechecks DB row every 10 min (no login). First accept clears pause. Schedule sweep conditionally updates `scheduled` → `sending` (`sentAt`) when `scheduledFor` passed & scheduler still member (else `returnScheduledNewsletterToDraft`, drops audience; IdP outage waits). Revival sweep inspects live jobs (never `updatedAt`) for `sending` campaigns.
- **Tests, headers, env:** Test send → requester only (no counts, inert footer). Headers: `List-Unsubscribe` (one-click HTTPS + `mailto:`), `List-Unsubscribe-Post`. `newsletterOrigins` requires `NESSIE_AUTH_SECRET`, `NESSIE_API_PUBLIC_URL`, `NESSIE_ADMIN_PUBLIC_URL` (local also needs matching `NESSIE_AUTH_SECRET`).

### What the server's answer does

Only `4yz`/`5yz` are refusals (`classifySmtpRefusal`: step + code + RFC 3463 status, never text); stray replies (e.g. `2yz`) say nothing (post-body = unknown). **3 consecutive refusals** w/ none accepted pause as `providerLimit`. Only address-naming statuses suppress (bare `550` does not).

|SMTP outcome|Recipient|Campaign|
|---|---|---|
|Accepted|`sent`|continues; clears pause|
|`RCPT` `5.1.1`/`5.1.2`/`5.1.3`/`5.1.6`/`5.1.10`/`5.2.1`|`bounced` (hard); adds skip list|continues|
|`RCPT` `x.2.x`, `4.1.x`, bare `450`|`failed`, `bounce='soft'` (never left; not skipped)|continues|
|`RCPT` other permanent (no status/policy)|deferred behind untried; 2nd turn → `failed` (never bounced/skipped)|continues|
|Other `4yz`, `RCPT` `x.1.7`/`x.1.8`, sender/`DATA`/body refusal|same as row above|pauses `providerLimit`|
|No answer after body|`failed` (`NEWSLETTER_OUTCOME_UNKNOWN`), never resent|pauses `senderUnavailable`|
|Connection lost pre-body|deferred; 2nd turn → `failed` (`NEWSLETTER_CONNECTION_LOST`)|pauses `senderUnavailable`|
|Auth/inactive/wrong team/missing password|`pending`|pauses `senderUnavailable`; bad password flags reconnect|

### What a send leaves behind

- `bounced` = hard only; soft = `bounce='soft'` on `sent` (left) or `failed` (never left).
- Counts: `sentCount` = `sent` + `bounced`; delivered = `sent − bounced` (`newsletterDelivered`); `openedCount`, `clickedCount`, `bouncedCount`, `failedCount`, `recipientCount` updated atomically w/ row settle. **Lock order everywhere: recipient row → campaign row.** `failure` = server reply or `NEWSLETTER_SEND_FAILURES`.
- Late DSN bounces: `syncCommsMailboxEndpoint` passes RFC 3464 `deliveryReport` → `recordNewsletterDeliveryReport` (same tx). `failed` + 6 `statusNamesDeadAddress` codes + matching address → hard bounce + skip list (campaign + CRM ref). Other `failed` → soft bounce (no skip); `delayed` stays trying. `failed` unknown-outcome or `sending` → `sent`. Unread mailboxes emit no late bounces.

## Public addresses

Non-expiring HMAC tokens (`newsletter-tokens.ts`, `NESSIE_AUTH_SECRET`). Bad token → `404`. `/newsletter/unsubscribe/:token` receives address + team/footer name only. Lock order: recipient → campaign.

|Path (`NEWSLETTER_PUBLIC_PATHS` / `NEWSLETTER_SIGNUP_PUBLIC_PATHS`)|Behavior|
|---|---|
|`GET /api/newsletter/o/:token.gif`|Counts open (1-min dedupe; no `HEAD`), 1px GIF|
|`GET /api/newsletter/c/:token/:index`|Counts click + first open (`opened >= clicked`; `HEAD` redirects, no count); redirects strictly to link table|
|`GET`/`POST /api/newsletter/unsubscribe/:token` (`…/resubscribe`)|Status / unsub (`{ scope, reason }` or RFC 8058 `List-Unsubscribe=One-Click` via `application/x-www-form-urlencoded` or `multipart/form-data` → list scope) / undo|
|`GET /api/newsletter/assets/:token`|Bytes w/ pinned image Content-Type|
|`GET /api/newsletter/forms/:id/public` · `GET /api/newsletter/forms/:id/challenge`|Public form / ALTCHA challenge (`no-store`, CORS `*`)|
|`POST /api/newsletter/subscribe/post-json?f=` · `GET /api/newsletter/subscribe/post-json?f=&c=`|JSON/form submit · JSONP|
|`POST /api/newsletter/subscribe/post?f=`|Plain form `303` redirect|
|`GET /api/newsletter/subscribe/confirm/:token`|Confirms (`HEAD` no-op); redirects to form/hosted page|

Unique campaign counts (`openedCount`, `clickedCount`, unsub) move once/recipient; `pending`/`failed`/`bounced` count nothing.

## Leaving, and coming back

- `NewsletterSuppression`: skip list by address (`unsubscribed`, `scopeKey` = list id or `all`; or `bounced`). Immediate effect; deleted list turns unsub into `all`.
- Widening list → `all` moves count across buckets. `all` declines CRM marketing; *Subscribe again* confirms ([consent](newsletter-signup-forms.md#consent)), lifts stops for list & `all` (keeps other-list stops & bounces), decrements loss count. `DELETE …/newsletter/suppressions/:id` alters skip list only (campaign record stands).

## Follow-up

- Opens/clicks/first unsub enqueue `newsletter.follow-up` 10m out (`newsletter-follow-up:<campaignId>:<10m window>`, skipped w/o agent). `worker/src/control/newsletter/follow-up.ts` fires trusted `newsletter.activity` ([internal events](internal-events.md)) under campaign lock for effective agent only (no wake cap; 10m window paces it).
- Setup: `chooseNewsletterFollowUpAgent` (`@nessie/team-admin`, same tx) calls `ensureNewsletterFollowUpTrigger` (1 enabled trigger per non-archived team agent; re-enables paused/stopped; ineligible → `NEWSLETTER_AGENT_NOT_ALLOWED`).
- Room: `ensureNewsletterFollowUpRoom` creates shared `newsletter-follow-up` room/team (found via triggers, survives rename). 1 thread/campaign; report links `followUpConversation` post-first-wake (if readable). Outbound email waits for approval. Archived room stops trigger; re-choosing recreates room.
- Payload: campaign info, `[since, until]`, counts, top links (≤¼ inline cap), clickers/openers/leavers w/ CRM refs (`NEWSLETTER_ACTIVITY_BOUNDS`, `buildNewsletterActivityPayload` drops openers → leavers → clickers to fit; `more` counts remainder for `newsletter_recipients_read`). Delivery stores window + counts only (no PII); trusted event keeps agent's own tools.
- Cursor: `followUpCursorAt` moves to newest activity read (never wall clock) in wake tx only when delivered/queued/folded; dedupe = campaign + job id. Reads up to `now - 30s` (`NEWSLETTER_FOLLOW_UP_SETTLE_MS`), re-enqueuing if newer rows exist.

## Agents

Campaign lists keep requested status incl. drafts ([agent-communication-scope.md](agent-communication-scope.md)). 19 builtin PA tools (`packages/runtime/src/builtin-newsletter-tools.ts`, `builtin-newsletter-design-tools.ts`, `builtin-newsletter-draft-tools.ts`, `worker/src/run/pa-tools/newsletter-*.ts`; [parity map](newsletter-agent-parity.md)); drafts link `/comms/newsletter/campaigns/<id>`; none sends.

|Tool|Function (`@nessie/team-admin` / runtime)|
|---|---|
|`newsletter_campaign_list`|`listNewsletterCampaigns` (`cursor`) + `readNewsletterChoices` (`listNewsletterSenders`, `listNewsletterAgents`)|
|`newsletter_campaign_read`|`readNewsletterCampaign` (`newsletterDesignerView`, `contentRevision`, `listNewsletterPictures`)|
|`newsletter_campaign_create` · `newsletter_campaign_update`|`createNewsletterCampaign` / `updateNewsletterCampaign` (`NewsletterCampaignUpdateSchema`)|
|`newsletter_campaign_duplicate` · `_resend`|`duplicateNewsletterCampaign` / `createNewsletterResend` (`campaign_created` audit)|
|`newsletter_content_set` · `newsletter_content_start` · `newsletter_content_edit`|`writeNewsletterContent` / `startNewsletterContent` / `editNewsletterContent` (`runNewsletterDesignerCall`, atomic `baseRevision`; refusals `"Not written"`)|
|`newsletter_report_read` · `newsletter_recipients_read`|`readNewsletterReport` (`ensureDeepCrmTeamLink`, `listVisibleCustomerAuthorities`) / `listNewsletterRecipients` (`NewsletterRecipientQuerySchema`)|
|`newsletter_template_list` · `_save`|`listNewsletterTemplates` / `saveNewsletterTemplate` (unique name case-insensitive)|
|`newsletter_design_list` · `_read` · `_use`|`loadNewsletterDesignListings` + `newsletterDesignMatches` / `designEmail` / `writeNewsletterContent` + `designMetaPatch`|
|`newsletter_stock_list`|`newsletter-stock.ts` trades & places|
|`newsletter_brand_read` · `_update`|`readNewsletterSettings` + `listNewsletterPictures` / `updateNewsletterSettings({ brand })` (audited)|

- Authority: acts as `effectiveUserId` (or turn user) in `resolveRunTeamId` via `resolveNewsletterPerson` (`scopeFor`: UOA live roles or local membership; no user = nothing). Wrong team reads as missing. Category **`newsletter`** (never `clients`, blocks customer wakes); writes in `EFFECTFUL_TOOL_CATEGORY_IDS`; no grant/approval (none sends).
- Disclosure: stamps team pre-read; pictures via `listPageSummaries` w/ viewer (versions feed sink like `kb_list`; folder space adds no scope); writes gated by `assertNewsletterWriteDestination` ([requester authority](disclosure-boundaries/requester-authority.md); PA's DM stays owner's).
- Follow-up wakes (`newsletterRunAccess` in `resolveWithheldRunToolIds`) hold only `NEWSLETTER_FOLLOW_UP_TOOL_IDS`: `newsletter_campaign_read`, `newsletter_report_read`, `newsletter_recipients_read` scoped to delivery's campaign while agent stays effective.

### The newsletter designer

- `POST /api/v1/comms/newsletter/designer/chat` (`NEWSLETTER_DESIGNER_TOOLS`): `email_set`, `email_insert_block`, `email_update_block`, `email_move_block`, `email_remove_block`, `email_set_style`, `email_set_subject`, plus `email_list_designs` & `email_use_design` (`api/src/services/newsletter-designer-designs.ts`, emits `set` + optional `meta` op). Runs on `resolveDesignerModel` + `resolveDesignerOutputTokens`; reads/writes no campaign (Done saves).
- Opens automatically only at `2xl`; else title-bar Assistant action (highlighted 3rd rail tab, selected on reopen; portal keeps chat/Puck; `BuilderLayout.tsx` folds Blocks/Style to phone sheets).
- `newsletter-designer-markup.ts` converts to/from `NEWSLETTER_RICH_TEXT` (dates like `"10. října…"` aren't lists). Calls run server-side first (`runNewsletterDesignerCall`; `newsletter-designer-forgiving.ts` parses JSON-string lists & omits unknown props; refusals `"Not changed"` w/ valid ids). Browser applies `tool_call.done` via `applyNewsletterDesignerOperation` → `applyDocument` (undoable; failures return in `notApplied`).
- Shared loop: `api/src/services/chat-tool-loop.ts` + `admin/src/facades/designer/chat-stream.ts` (`useDesignerChat`, `useNewsletterDesignerChat`); stops on `STALLED_ROUNDS` (3 identical rounds).

## Paired MCP programs

Selected-team services (`nessie_newsletter_*`):

|Suffix|Scope|Action|
|---|---|---|
|`campaign_list`, `campaign_get`|`clients_read`|List/read (`needs`, `sendAuthorization`)|
|`campaign_create`, `campaign_update`, `campaign_delete`, `campaign_duplicate`, `campaign_resend`, `campaign_unschedule`, `campaign_audience_resolve`|`clients_write`|Draft CRUD, copy, resend, unschedule, resolve audience as caller|
|`campaign_send_authorization_get`, `report_read`, `recipients_list`, `senders_list`, `agents_list`, `templates_list`, `pictures_list`|`clients_read`|Auth state, report, pickers, Docs folder pictures (upload via `nessie_doc_file_create`, `documents_write`)|
|`design_list`, `design_get`, `stock_list` / `design_use`|`clients_read`/`clients_write`|Catalogue search/read; apply design over `baseRevision`|
|`content_set`, `content_start`, `content_edit`|`clients_write`|Write/start/edit draft (`NEWSLETTER_DESIGNER_BLOCK_REFERENCE`, `baseRevision`)|
|`template_save`, `template_delete`|`clients_write`|Save/delete templates|
|`campaign_test_send`, `campaign_send`, `campaign_schedule`, `campaign_resume`|`clients_send`|Test/send (`+ clients_write` for audience)/schedule (`at` w/ TZ)/resume held epoch|
|`settings_get` / `settings_update`, `list_agent_set`|`clients_read`/`clients_write`|Settings, brand, challenge key (changing provider w/ held secret → `NEWSLETTER_CHALLENGE_NOT_CONFIGURED`; secret set in browser URL)|
|`subscriber_alerts_get`, `subscriber_alert_agents_list` / `subscriber_alerts_update`|`clients_read`/`clients_write`|Caller's subscriber alert prefs|
|`record_get` / `record_consent_set`, `suppression_remove`|`clients_read`/`clients_write`|CRM consent, suppressions, recent campaigns|

## Signup forms

See [newsletter signup forms](newsletter-signup-forms.md).

### Signup forms over MCP

- `clients_read`: `nessie_newsletter_signup_form_list`, `nessie_newsletter_signup_form_get` (`embedCode`, `pageUrl`), `nessie_newsletter_signup_form_properties`, `nessie_newsletter_signup_list`.
- `clients_write`: `nessie_newsletter_signup_form_create`, `nessie_newsletter_signup_form_update`, `nessie_newsletter_signup_form_delete`, `nessie_newsletter_signup_delete` (field edits send full ordered `changes.fields`).
- `clients_send`: `nessie_newsletter_signup_resend`. Missing challenge keys return `challengeSetupUrl`.

## Who may do what

- Selected team via `resolveCommsConversationScope` ([team model](team-model.md)); wrong team → `NEWSLETTER_CAMPAIGN_NOT_FOUND`; no team → empty lists / `404`. Refusals use `NEWSLETTER_ERROR_CODES`.
- Under `/api/v1/comms/newsletter` (`routes/comms/newsletter*.ts`): `GET`/`POST /campaigns`; `GET`/`PATCH`/`DELETE /campaigns/:id`; `PUT …/content`; `POST …/duplicate`, `…/audience`, `…/send`, `…/schedule`, `…/unschedule`, `…/test`, `…/resend`, `…/resume`; `GET …/report`, `…/recipients`, `…/send-authorization`; `GET`/`POST /templates`, `DELETE /templates/:id`; `GET`/`PUT /settings`, `PUT /settings/list-agents/:listId`; `GET /senders`, `/agents`, `/records/:recordId`; `DELETE /suppressions/:id`. Permitted origin + JSON (`{ "delete": true }` on DELETE); create `201`, delete `204`.
- Follow-up candidates = `listCommsEndpointAgentCandidates` (shared team agent visible to team & caller; else `NEWSLETTER_AGENT_NOT_ALLOWED`). Recipient filters are fact-based (matching strip totals), paged forward by email.

## The admin

In **Settings → Your brand → Your pages**, the web editor saves each finished
row on blur or a change of network. The API replaces the entire list, so writes
run in order against the last accepted list, including when networks repeat.
A blank or incomplete address stays in the editor with an inline error. Other
rows can save without dropping the previous address. Remove deletes a row.
The page tool waits for unfinished edits to be resolved before replacing the list.

Loaded campaign setup, reports and both kinds of form pass the same Back action
to `ScreenHeader` as their loading states. The shell resolves Back when present.
The page fallback returns to campaigns, signup forms or contact forms respectively.

- `admin/src/components/features/comms/newsletter/`, facade `admin/src/facades/comms-newsletter/hooks.ts` (1 query-key root; waits before showing empty).
- `StartingPoints` / `StartEmailDialog` (`useStartingPoint`): Layouts (`email/layouts.ts`, `EmailWireframe`), Designs (`presets.ts`, `EmailThumbnail`), templates, past campaigns (Blank first).
- When campaigns load after the dialog opens, the first visible past campaign supplies both the preview and the copy. Selecting it pins its ID across refreshes. If it disappears, require a new choice. Keep both starting dialogs locked through the design subject and preview update.
- New campaign, signup form and contact form wait for a successful contact-list read before Create. On web, Retry reloads just the lists and preserves the draft name and list choice. The tables keep existing rows visible and leave unresolved list names blank. The `retry-lists` fixture refuses the first list read when the tester types a name.
- Checklist ticks 4 required steps (`newsletterMissingSteps`: recipients, sender, subject, email); follow-up optional; missing postal address = note; test send needs all except list.
- Test, Send and Schedule use the stored campaign. On web the buttons wait for setup writes and for the visible sender name, subject and preview text to match the saved values. After refusal, blur the edited field to retry or restore its original text. Android waits for the inline edits to be saved or undone. iOS edits in a sheet and locks the screen during writes. The `draft-ready` journey holds and refuses requests in the local fixture.
- Autosave on choice/blur/debounce; inline `NEWSLETTER_*` errors; audience dialog restarts until `ready` (`NEWSLETTER_AUDIENCE_NOT_READY` restarts; `CRM_*` Retry; `NEWSLETTER_PICTURE_UNAVAILABLE` points to builder); UI language sent on send/schedule/test.
- Rates divide by `newsletterDelivered` (hidden while sending). `resendAudience` feeds resend dialog. Cross-links: `/comms/customers/…` Newsletters section; contact list header opens `/comms/newsletter?new=1&list=<id>`. Unsubscribe page re-reads after mutations.

## Current-page Site agent

See [newsletter agent doors](newsletter-agent-parity.md#current-page-site-agent).

## Verification

- `pnpm exec turbo run test:newsletter-overlap --filter=@nessie/worker --concurrency=1` (exclusive DB, `TZ=UTC`, test ring, normal `^build`; disjoint exhaustive `SKIP LOCKED` claims ≤20, 1 send/ID).
- `pnpm exec turbo run test:newsletter-mcp --filter=@nessie/api` (`DATABASE_URL`, `TZ=UTC`; `/mcp` + SMTP fixture + `api/test/newsletter-designs-mcp-db.test.ts`).
- `pnpm exec turbo run test:newsletter` (`DATABASE_URL`, `TZ=UTC`; exclusive DB for sweeps): `worker/test/db/newsletter-*.test.ts` (`worker/test/db/newsletter-signup-confirmation.test.ts`, `newsletter-consent-write.test.ts`, `worker/test/db/newsletter-tools.test.ts`, `worker/test/db/newsletter-design-tools.test.ts`), `api/test/newsletter-signup-*-db.test.ts`, `newsletter-consent-db.test.ts`, `newsletter-embed-*.test.ts`, `api/test/newsletter-designer.test.ts`, `api/test/newsletter-designer-designs.test.ts`.
- Same gate (non-route): `packages/team-admin` `newsletter-signup-fields.test.ts`, `packages/schemas` `newsletter-signup-email.test.ts` + `newsletter-designer*.test.ts`, `packages/runtime` `builtin-newsletter-tools.test.ts`, `@nessie/newsletter-designs` `test/catalogue.test.ts`, `admin/test/newsletter-designs.test.ts` + `test/newsletter-designer-chat*.test.ts`.
- `pnpm exec turbo run test:newsletter-embed --filter=@nessie/api` (no DB; minified `jsdom` + `altcha-lib` `verifySolution`, Workers; helper `api/test/support/altcha-solution.ts`).
- `pnpm --filter @nessie/admin test:e2e:newsletter` (mocked API validated against contract schemas, desktop + phone).

### Original authority for scheduled sending and subscriber alerts

- Send/Schedule capture immutable original human source (migration `20261018017000_capture_scheduled_source_authority`, nullable refs, no inferred old logins). Scheduled start, mailbox use, handoff re-admit under DB locks; replacement login cannot revive; legacy bound sends stay held for review.
- Subscriber prefs capture saving person; changing/re-authorizing starts new window checked under lock. Recipient email comes from exact-team live UOA directory (never local profile; local checks exact team membership).
