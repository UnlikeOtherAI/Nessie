# Newsletter: what a person clicks, and the door an agent uses

Parity map for **Clients › Newsletter** across 3 doors (each calls the button's underlying function w/ its route auth; [PA tools](personal-assistant-tools.md), [paired agents](paired-agents.md), [newsletter](newsletter.md)):
- **Paired MCP:** `api/src/mcp/tools/`
- **Builtins:** `packages/runtime/src/builtin-newsletter*.ts` -> `worker/src/run/pa-tools/newsletter-*.ts`
- **Page tools (WebMCP):** `@nessie/site-agent-browser` (`generic` = `page_inspect`, `page_click`, `page_fill`, `page_select`, `page_blur`, `page_scroll`; native file inputs stay human-picker per [capability verification](../testing/site-agent-capabilities.md))

Paired newsletter/outreach/form tools check current UOA membership + selected-team roles (shared mailbox/CRM checks). Resend draft needs `clients_write`; send/schedule/test need `clients_send`. Native iOS/Android header actions (`ScreenHeader` -> `useScreenBar`: Preview, Duplicate, Delete, Resend, View email) sit outside page-tool DOM (**gap**: browser-only). `—` = absent (`gap` = unintentional).

## Campaigns

| Action (where) | Route / fn | Paired MCP | Builtin | Page | Absence reason |
| --- | --- | --- | --- | --- | --- |
| List, filter, search, home order | `GET /campaigns`, `listNewsletterCampaigns` (browser filter/sort `newsletter-model.ts`) | `nessie_newsletter_campaign_list` (newest created) | `newsletter_campaign_list` (`status`, `q`, `cursor`, `limit`; home order) | generic | |
| Open campaign (`needs`, resend banner) | `GET /campaigns/:id`, `readNewsletterCampaign` | `nessie_newsletter_campaign_get` (`needs`, `resend`, `sendAuthorization`) | `newsletter_campaign_read` (needs/resend line 1) | generic | |
| New campaign (blank/layout/template/past; `NewCampaignDialog`) | `POST /campaigns`, `createNewsletterCampaign` | `nessie_newsletter_campaign_create` (blank, `templateId`, `fromCampaignId`) | `newsletter_campaign_create` | generic | **Gap:** no layout list (`email/layouts.ts` `start.kind: 'content'`); tools use `content_set` |
| Write email on existing draft from template/past (`StartEmailDialog`) | `PUT …/content`, `startNewsletterContent` -> `writeNewsletterContent` | `nessie_newsletter_content_start` | `newsletter_content_start` | generic | |
| Start from design (`StartingPoints` › Designs, `DesignStore`) | `PUT …/content` + `PATCH /campaigns/:id` (`designMetaPatch`) | `nessie_newsletter_design_use` | `newsletter_design_use` | `newsletter_designs_*` | |
| Rename title | `PATCH /campaigns/:id`, `updateNewsletterCampaign` | `nessie_newsletter_campaign_update` | `newsletter_campaign_update` | generic | Tools also rename scheduled/sent & change follow-up agent (route allows; UI omits) |
| List, sender, from name, subject, preview, follow-up agent (`SetupRows`) | `PATCH /campaigns/:id` | `nessie_newsletter_campaign_update` (+ `nessie_newsletter_senders_list`, `nessie_newsletter_agents_list`) | `newsletter_campaign_update` (choices in `newsletter_campaign_list`) | generic | |
| Duplicate (`DuplicateDialog`) | `POST …/duplicate`, `duplicateNewsletterCampaign` | `nessie_newsletter_campaign_duplicate` | `newsletter_campaign_duplicate` | generic | |
| Delete draft | `DELETE /campaigns/:id` | `nessie_newsletter_campaign_delete` | — | generic | Deliberate: no builtin deletes ([newsletter](newsletter.md)) |
| Preview (`EmailPreviewDialog`) | `renderNewsletterHtml` (browser) | `nessie_newsletter_campaign_get` (doc only) | — | generic | **Gap:** no rendered HTML tool |
| Send test | `POST …/test` | `nessie_newsletter_campaign_test_send` (`clients_send`) | — | generic | Deliberate: builtins never send |
| Send / Schedule (`SendDialogs`) | `POST …/audience`, `…/send`, `…/schedule` | `nessie_newsletter_campaign_audience_resolve` (`clients_write`), then `_send`/`_schedule` (`clients_send`; `at` Z/offset, `language` footer) | — | generic | Deliberate: builtins never send (reads CRM as signed-in user) |
| Unschedule | `POST …/unschedule` | `nessie_newsletter_campaign_unschedule` | — | generic | Deliberate for builtins |
| Resend draft (`ResendDialog`) | `POST …/resend`, `createNewsletterResend` | `nessie_newsletter_campaign_resend` (`clients_write`) | `newsletter_campaign_resend` | generic | Creates draft; sent normally |
| Resume held send (`ResumeDialog`) | send auth + `…/resume` | `nessie_newsletter_campaign_send_authorization_get`, `_resume` (`expectedEpochId` = `epochId`; `campaign_get` flags held) | — | generic | Deliberate for builtins |

## The email builder

| Action (where) | Route / fn | Paired MCP | Builtin | Page | Absence reason |
| --- | --- | --- | --- | --- | --- |
| Edit all 31 block kinds & style (Blocks/Style panels) | Puck `setData`, `useBuilderSave` -> `PUT …/content` | `nessie_newsletter_content_set` (`NEWSLETTER_DESIGNER_BLOCK_REFERENCE`), `_edit` (`editNewsletterContent`) | `newsletter_content_set` (`email_set` form), `newsletter_content_edit` | `newsletter_inspect`, `newsletter_select`, `newsletter_edit` (`item` handle; Text `markup`/`align`), `newsletter_order`, `newsletter_insert`, `newsletter_remove`, `newsletter_duplicate`, `newsletter_style` (`null` resets font/colour/corners) | |
| Duplicate block (`BuilderActionBar`) | Puck `duplicate` -> `useBuilderSave` | `nessie_newsletter_content_edit` / `_set` | `newsletter_content_edit` / `_set` | `newsletter_duplicate` | |
| Undo / redo | Puck history | — | — | generic | Write tools replace email; undo on canvas |
| Pick folder picture (`PicturePicker`) | `listNewsletterPictures` over `listPageSummaries` | `nessie_newsletter_pictures_list` | in `newsletter_campaign_read` & `newsletter_brand_read` | generic | |
| Upload picture (`PicturePicker`) | `POST /api/v1/knowledge/uploads` | `nessie_doc_file_create` (`documents_write`) into `settings_get` folder | — | — (file input) | **Gap:** builtins lack upload; page stops at file picker |
| Pick stock picture (`StockPictures`) | `stockId` on Picture block | `nessie_newsletter_stock_list` + `content_set` | `newsletter_stock_list` | generic | |
| Builder designer chat (`NewsletterDesignerChat`) | `POST /designer/chat` | — | — | generic | Designer is an agent (`NEWSLETTER_DESIGNER_TOOLS` + `email_list_designs`, `email_use_design`) |
| Save as template (builder › More) | `POST /templates`, `saveNewsletterTemplate` (unique name CI) | `nessie_newsletter_template_save` (`campaignId` or doc) | `newsletter_template_save` (campaign email) | generic | |
| Reload on conflict / retry save | `useBuilderSave` | `NEWSLETTER_CONTENT_CONFLICT` + revision | refusal states revision | generic (page tools refuse while conflicted) | |

## Designs and the brand

| Action (where) | Route / fn | Paired MCP | Builtin | Page | Absence reason |
| --- | --- | --- | --- | --- | --- |
| Browse/filter/search (`DesignStorePane`) | `loadNewsletterDesigns`, `newsletterDesignMatches` | `nessie_newsletter_design_list` | `newsletter_design_list` | `newsletter_designs_inspect` (max 24, `truncated`), `_filter` | |
| Retry failed load | `useNewsletterDesigns().retry` | — | — | generic (`inspect` reports `failed`) | Server-bundled catalogue |
| Picture source (`IndustryStrip`) | `designChoiceFor` (trade writes `PUT /settings`) | `pictures` on `nessie_newsletter_design_get`/`_use`; trade via `nessie_newsletter_settings_update` | `pictures` on `newsletter_design_read`/`_use`; trade via `newsletter_brand_update` | `newsletter_designs_pictures` | |
| Open design, palette, fonts, width (`DesignPreview`) | `designEmail` | `nessie_newsletter_design_get` (`palette`, `fonts`, `language`) | `newsletter_design_read` | `newsletter_designs_open`, `_choose`, `_width`, `_back` | Preview width is UI-only |
| Use design | see Campaigns | `nessie_newsletter_design_use` | `newsletter_design_use` | `newsletter_designs_use` | |
| Trade (`Settings › Brand`) | `PUT /settings` `brand.industry`, `updateNewsletterSettings` | `nessie_newsletter_settings_update` (`patch.brand.industry`) | `newsletter_brand_update` | `newsletter_brand_trade` | |
| Social pages | `PUT /settings` `brand.socialLinks` | `nessie_newsletter_settings_update` (`patch.brand.socialLinks`) | `newsletter_brand_update` | `newsletter_brand_pages` (full list) | |
| Own picture / clear | `PUT /settings` `brand.ownPictures` (`nextNewsletterBrand`) | `nessie_newsletter_settings_update` (`patch.brand.ownPictures`) | `newsletter_brand_update` | `newsletter_brand_clear_picture`, `_open_picker` | |
| Read brand | `GET /settings` | `nessie_newsletter_settings_get` | `newsletter_brand_read` | `newsletter_brand_inspect` | |

## Settings

| Action (where) | Route / fn | Paired MCP | Builtin | Page | Absence reason |
| --- | --- | --- | --- | --- | --- |
| Default follow-up agent, pictures folder, postal address | `PUT /settings` | `nessie_newsletter_settings_update` (`agents_list`; `nessie_space_list` + `nessie_doc_list`) | — | generic | **Gap:** builtins mirror brand only |
| Follow-up agent per list | `PUT /settings/list-agents/:listId` | `nessie_newsletter_list_agent_set` (`nessie_clients_contactlists_list`) | — | generic | **Gap:** builtins |
| Challenge provider & site key | `PUT /settings` `challenge` (refuses swap w/o secret: `NEWSLETTER_CHALLENGE_NOT_CONFIGURED`) | `nessie_newsletter_settings_update` (no secret: same-provider site key, first provider, or `null`; returns `challengeSettingsUrl`) | — | generic | Secret typed by person only |
| Subscriber alerts (`SubscriberAlertSettings`) | subscriber-alert routes | `nessie_newsletter_subscriber_alerts_get`, `_update` (all 4 fields; `agentId: null` = own assistant for `notification`), `nessie_newsletter_subscriber_alert_agents_list` | — | generic | **Gap:** builtins |
| Delete template (`StartingPoints` › Saved) | `DELETE /templates/:id` | `nessie_newsletter_template_delete` | — | generic | Deliberate: no builtin deletes |
| List templates | `GET /templates` | `nessie_newsletter_templates_list` | `newsletter_template_list` (names; IDs feed `content_start`/`campaign_create`) | generic | |

## Reports

| Action (where) | Route / fn | Paired MCP | Builtin | Page | Absence reason |
| --- | --- | --- | --- | --- | --- |
| Performance averages (`PerformanceTab`) | browser from `GET /campaigns` (mean of opened/clicked/unsub ÷ (sent−bounced); 12m default, 3m, all) | counts on `nessie_newsletter_campaign_list` (formula in description) | counts on `newsletter_campaign_list` | generic (chart tables readable) | Model computes mean from counts |
| Campaign report (`ReportOverview`) | `GET …/report`, `readNewsletterReport` (CRM auth via `listVisibleCustomerAuthorities`) | `nessie_newsletter_report_read` | `newsletter_report_read` (follow-up link) | generic | |
| Recipients (`RecipientsTab`) | `GET …/recipients`, `listNewsletterRecipients` | `nessie_newsletter_recipients_list` (`meta.nextCursor` -> `cursor`) | `newsletter_recipients_read` (`cursor`) | generic | |

## People and signup forms

| Action (where) | Route / fn | Paired MCP | Builtin | Page | Absence reason |
| --- | --- | --- | --- | --- | --- |
| CRM person › Newsletters (`NewsletterRecordBlock`) | `GET /records/:recordId`, consent write, `DELETE /suppressions/:id` | `nessie_newsletter_record_get`, `nessie_newsletter_record_consent_set`, `nessie_newsletter_suppression_remove` | — | generic | **Gap:** builtins |
| Outreach batches (`OutreachRecordBatches`) | `GET` by `recordId` ([outreach](outreach.md)) | `nessie_clients_outreach_list` (`recordId`) | `clients_outreach_manage` `batch_list` | generic | |
| Newsletter to list (list header) | opens New campaign w/ list | `nessie_newsletter_campaign_create` (`listId`) | `newsletter_campaign_create` (`listId`) | generic | |
| Signup form for list (list header) | opens new signup form w/ list | `nessie_newsletter_signup_form_create` (`listId`) | — | generic | **Gap:** builtins |
| Signup forms CRUD (`signup/`) | signup form routes | `nessie_newsletter_signup_form_list`, `_get` (`embedCode`, `pageUrl`, `assistantBrief`), `_properties`, `_create`, `_update` (`fields`, `channel`, `listId`, `senderConnectionId`), `_delete` | — | generic | **Gap:** builtins. Any writable CRM property allowed ([signup forms](newsletter-signup-forms.md)); UI offers email + <=2 name fields |
| Signups (`SignupsTab`) | signup routes | `nessie_newsletter_signup_list`, `_resend` (`clients_send`), `_delete` | — | generic | Resend deliberate (sends); list/delete **gap** |
| Copy embed snippet (`SignupEmbedTab`) | clipboard | `embedCode` in `nessie_newsletter_signup_form_get` | — | generic | Clipboard is user's |

Public subscribe/unsubscribe pages are recipient-facing (no agent door).

## Current-page Site agent

- **`NewsletterEditor`:** owns Puck doc, schema-checked `onChange`, shared Site agent registration. Block renderers publish own element refs, clipped against frame viewport, visible preview, scroll ancestors (never walks frame DOM or exposes child arrays, stored block/picture IDs). Bounded text + transient refs; no campaign/team data in schemas.
- **Visibility & outline:** full settings returned only for fully visible blocks (taller-than-preview counts while filling it). All blocks appear in `outline` (kind, place, short ref, no settings); `newsletter_select` scrolls block into view before read/edit (`newsletter_select_to_read_first`). Page root needs only intersection; protected descendants hide only their own block. Only canvas-represented props returned (link targets & alt drafts stay in fields/picker).
- **Design store & Brand (`designs/design-store-site-agent.ts`, `designs/brand-site-agent.ts`):** `newsletter_designs_inspect` (step, kind, search, picture source; <=24 designs w/ 1-use refs or open design schemes/fonts/places/widths), `_filter` (`newsletterDesignMatches`), `_pictures`, `_open`, `_choose`, `_width`, `_back`, `_use`; `newsletter_brand_inspect`, `_trade`, `_pages`, `_clear_picture` (via `useUpdateNewsletterSettings`), `_open_picker` (opens `PicturePicker` only). All fenced by selected team, surface, cancel, schema, 1-use observation.
- **Builder mutations:** Puck public selection/`setData`/actions + shared ops (`newsletter_duplicate` fires block Duplicate button). Safe designer markup only (no raw HTML); Text preserves `align` unless overridden. List items keyed by `item` handle (echo preserves unread props like picture/link; no handle = new; unknown/dup -> `newsletter_unknown_list_item`). `newsletter_style` accepts `null` to reset heading font/email colour/button corners. Containers move/remove/change columns once children are outlined. Fixed footer excluded.
- **Write fences:** fresh observation + selected block (where needed) + doc/selection/geometry/save-state/perms/active-editor/readonly/team-generation/lifetime checks. Waits for rendered update; returns `applied_locally`, `persisted: false`. Only `useBuilderSave` persists (base revision); conflicts block further agent writes. Active-editor guard tracks focused doc (retained iframe `activeElement` and completed radio/select choices are not unfinished drafts).
- **Verification:** `@nessie/admin#test:site-agents` (render-free; covers builder, designs, brand); local headless `test:e2e:site-agent-newsletter-designs` (1280/390 px); `pnpm --filter @nessie/admin test:e2e:site-agent-newsletter` (real `NewsletterEditor` + `useBuilderSave` + mock base-revision/conflict endpoint, 1280/390 px; external `SITE_AGENT_PILOT_EVIDENCE_DIR`). Selection/edits/autosave keep registration stable; perm/owner changes retire it; composite capability fingerprint includes DOM interaction shape across the 7 stable semantic defs.
