# Newsletter: what a person clicks, and the door an agent uses

Every action a person can take in Clients › Newsletter, against the three
doors an agent has to it: a paired MCP program (`api/src/mcp/tools/`), Nessie's
own agents' builtins (`packages/runtime/src/builtin-newsletter*.ts`, run by
`worker/src/run/pa-tools/newsletter-*.ts`) and the page tools of the screen the
person has open (WebMCP, `@nessie/site-agent-browser`). Each door calls the
function the button calls, with that route's authorization
([personal-assistant tools](personal-assistant-tools.md),
[paired agents](paired-agents.md)). The owning standard is
[newsletter](newsletter.md).

How to read the page-tool column: every ordinary control (a button, a field, a
select, a tab, a dialog) is operated by the browser SDK's generic page tools
(`page_inspect`, `page_click`, `page_fill`, `page_select`, `page_blur`,
`page_scroll`); the column says **generic** for those. A surface that is not
ordinary controls registers capabilities of its own, named in the column. A
native file input is never operated by a page tool: that is the human-picker
boundary of [capability verification](../testing/site-agent-capabilities.md).

A dash (—) is a door that is absent. Every absence has its reason in the last
column; "gap" marks one that is not deliberate.

## Campaigns

| Action (where) | Route / function | Paired MCP | Builtin | Page tool | Why absent |
| --- | --- | --- | --- | --- | --- |
| List campaigns (Newsletter home) | `GET /campaigns`, `listNewsletterCampaigns` | `nessie_newsletter_campaign_list` | `newsletter_campaign_list` | generic | |
| Open a campaign (row) | `GET /campaigns/:id`, `readNewsletterCampaign` | `nessie_newsletter_campaign_get` | `newsletter_campaign_read` | generic | |
| New campaign: name, list, blank / layout / template / past campaign (`NewCampaignDialog`) | `POST /campaigns`, `createNewsletterCampaign` | `nessie_newsletter_campaign_create` (blank, `templateId`, `fromCampaignId`) | `newsletter_campaign_create` | generic | A layout is the admin's own arrangement (`email/layouts.ts`) sent as `start.kind: 'content'`; MCP and builtins write it with `content_set` instead: gap, no layout list over MCP or builtins |
| New campaign or Write the email from a design (`StartingPoints` › Designs, `DesignStore`) | `PUT …/content` (`writeNewsletterContent`) then `PATCH /campaigns/:id` for an empty subject and preview text (`designMetaPatch`) | `nessie_newsletter_design_use` | `newsletter_design_use` | `newsletter_designs_*` (store) | |
| Rename (title) | `PATCH /campaigns/:id`, `updateNewsletterCampaign` | `nessie_newsletter_campaign_update` | `newsletter_campaign_update` | generic | |
| Recipients list, sender, from name, subject, preview text, follow-up agent (`SetupRows`) | `PATCH /campaigns/:id` | `nessie_newsletter_campaign_update`; choices from `nessie_newsletter_senders_list`, `nessie_newsletter_agents_list` | `newsletter_campaign_update`; choices in `newsletter_campaign_list` | generic | |
| Duplicate (row menu, `DuplicateDialog`) | `POST …/duplicate`, `duplicateCampaign` | `nessie_newsletter_campaign_duplicate` | — | generic | Builtins prepare; `newsletter_campaign_create` with `fromCampaignId` copies the email only: gap for the other fields |
| Delete a draft (row menu) | `DELETE /campaigns/:id` | `nessie_newsletter_campaign_delete` | — | generic | Deliberate: no builtin deletes ([newsletter](newsletter.md) → "Agents") |
| Preview as it arrives (`EmailPreviewDialog`) | `renderNewsletterHtml` in the browser | `nessie_newsletter_campaign_get` returns the document; no rendered HTML | — | generic (opens the dialog) | Gap: no tool returns the rendered HTML |
| Send a test to my inbox | `POST …/test` | `nessie_newsletter_campaign_test_send` (`clients_send`) | — | generic | Deliberate for builtins: nothing a builtin does sends |
| Send, Schedule (`SendDialogs`, after the audience is read) | `POST …/audience`, `…/send`, `…/schedule` | `nessie_newsletter_campaign_audience_resolve`, `nessie_newsletter_campaign_send`, `nessie_newsletter_campaign_schedule` (`clients_send`) | — | generic | Deliberate for builtins: sending reads the CRM as a signed-in person |
| Back to draft (scheduled) | `POST …/unschedule` | `nessie_newsletter_campaign_unschedule` | — | generic | Deliberate for builtins |
| Resend to who missed it (`ResendDialog`) | `POST …/resend` | `nessie_newsletter_campaign_resend` (`clients_send`) | — | generic | Deliberate for builtins |
| Review and resume a held send (`ResumeDialog`) | send authorization + `…/resume` | `nessie_newsletter_campaign_send_authorization_get`, `nessie_newsletter_campaign_resume` | — | generic | Deliberate for builtins |

## The email builder

| Action (where) | Route / function | Paired MCP | Builtin | Page tool | Why absent |
| --- | --- | --- | --- | --- | --- |
| Add, edit, move, remove blocks of all 31 kinds; style (canvas, Blocks and Style panels) | Puck `setData`, saved by `useBuilderSave` → `PUT …/content` | `nessie_newsletter_content_set` (whole email, blocks described by `NEWSLETTER_DESIGNER_BLOCK_REFERENCE`) | `newsletter_content_set` (the same reference, `email_set`'s form) | `newsletter_inspect`, `newsletter_select`, `newsletter_edit`, `newsletter_order`, `newsletter_insert`, `newsletter_remove`, `newsletter_style` | MCP and builtins replace the whole email, never one block: gap by design of the write (one revision-fenced replace) |
| Undo, redo | Puck history | — | — | generic | A write tool replaces the email; the person undoes on the canvas |
| Choose a picture from the folder (`PicturePicker`) | Documents listing of the pictures folder | `nessie_newsletter_pictures_list` | pictures in `newsletter_campaign_read` | generic (in the picker) | |
| Upload a picture into the folder (`PicturePicker`) | Documents upload (`POST /api/uploads`) | `nessie_doc_file_create` (`documents_write`) | — | — (native file input) | Gap for builtins: no picture upload; page tools stop at the native file picker |
| Choose a stock picture (`StockPictures`) | `stockId` on a Picture block | `nessie_newsletter_stock_list`, then `stockId` in `content_set` | `newsletter_stock_list` | generic | |
| Ask the designer beside the canvas (`NewsletterDesignerChat`) | `POST /designer/chat` | — | — | generic (the chat composer) | The designer is itself an agent; its tools are `NEWSLETTER_DESIGNER_TOOLS` plus `email_list_designs` and `email_use_design` |
| Save as template (builder › More) | `POST /templates`, `saveTemplate` | `nessie_newsletter_template_save` (a content document) | `newsletter_template_save` (a campaign's email) | generic | |
| Reload after a conflict, retry a failed save | `useBuilderSave` | conflict answered as `NEWSLETTER_CONTENT_CONFLICT` with the revision | refusal says the revision now | generic; page tools refuse while conflicted | |

## Designs and the brand

| Action (where) | Route / function | Paired MCP | Builtin | Page tool | Why absent |
| --- | --- | --- | --- | --- | --- |
| Browse, filter by kind, search designs (`DesignStorePane`) | `loadNewsletterDesigns`, `newsletterDesignMatches` | `nessie_newsletter_design_list` | `newsletter_design_list` | `newsletter_designs_inspect` (24 designs at most, `truncated`), `newsletter_designs_filter` | |
| Try again after the designs failed to load | `useNewsletterDesigns().retry` | — | — | generic (inspect reports `failed`) | The catalogue is in the server's own bundle; an MCP or builtin call loads it or fails |
| Whose pictures: each design's own, the team's, a trade (`IndustryStrip`) | `designChoiceFor`; a trade picked here is saved as the brand's (`PUT /settings`) | `pictures` on `nessie_newsletter_design_get` / `_use`; trade via `nessie_newsletter_settings_update` | `pictures` on `newsletter_design_read` / `_use`; trade via `newsletter_brand_update` | `newsletter_designs_pictures` | |
| Open a design; choose its colour scheme and font pair; desktop or phone width (`DesignPreview`) | `designEmail` | `nessie_newsletter_design_get` (`palette`, `fonts`, `language`) | `newsletter_design_read` | `newsletter_designs_open`, `newsletter_designs_choose`, `newsletter_designs_width`, `newsletter_designs_back` | Width is how the preview is drawn; MCP and builtins read the email itself |
| Use this design | see "New campaign … from a design" | `nessie_newsletter_design_use` | `newsletter_design_use` | `newsletter_designs_use` | |
| Trade (Settings › Brand) | `PUT /settings` `brand.industry`, `updateNewsletterSettings` | `nessie_newsletter_settings_update` (`patch.brand.industry`) | `newsletter_brand_update` | `newsletter_brand_trade` | |
| Social pages | `PUT /settings` `brand.socialLinks` | `nessie_newsletter_settings_update` (`patch.brand.socialLinks`) | `newsletter_brand_update` | `newsletter_brand_pages` (the whole list of finished rows) | |
| Own picture for a place; clear it | `PUT /settings` `brand.ownPictures` (`nextNewsletterBrand` keeps only the folder's pictures) | `nessie_newsletter_settings_update` (`patch.brand.ownPictures`) | `newsletter_brand_update` | `newsletter_brand_clear_picture`, `newsletter_brand_open_picker` (opens `PicturePicker`; choosing stays with the picker's controls) | |
| Read the brand | `GET /settings` | `nessie_newsletter_settings_get` | `newsletter_brand_read` | `newsletter_brand_inspect` | |

## Settings

| Action (where) | Route / function | Paired MCP | Builtin | Page tool | Why absent |
| --- | --- | --- | --- | --- | --- |
| Default follow-up agent, pictures folder, postal address | `PUT /settings` | `nessie_newsletter_settings_update` | — | generic | Gap for builtins: only the brand is mirrored |
| Follow-up agent per list | `PUT /settings/list-agents/:listId` | `nessie_newsletter_list_agent_set` | — | generic | Gap for builtins |
| Form challenge provider and site key | `PUT /settings` `challenge` | `nessie_newsletter_settings_update` (no secret) | — | generic | The secret is typed by a person only ([clients agent parity](../plans/2026-11-22-clients-agent-parity.md) → "What stays with a person"); the tools return `challengeSettingsUrl` |
| My subscriber alerts (`SubscriberAlertSettings`) | subscriber-alert routes | `nessie_newsletter_subscriber_alerts_get`, `_update`, `nessie_newsletter_subscriber_alert_agents_list` | — | generic | Gap for builtins |
| Delete a saved template (`StartingPoints` › Saved) | `DELETE /templates/:id` | `nessie_newsletter_template_delete` | — | generic | Deliberate: no builtin deletes |
| List saved templates | `GET /templates` | `nessie_newsletter_templates_list` | `newsletter_template_list` | generic | |

## Reports

| Action (where) | Route / function | Paired MCP | Builtin | Page tool | Why absent |
| --- | --- | --- | --- | --- | --- |
| Performance: delivered, opened, clicked, links, first day, why people left (`PerformanceTab`, `ReportOverview`) | `GET …/report`, `readNewsletterReport` | `nessie_newsletter_report_read` | `newsletter_report_read` | generic | |
| Recipients: filter by fact, search, load more (`RecipientsTab`) | `GET …/recipients`, `listNewsletterRecipients` | `nessie_newsletter_recipients_list` | `newsletter_recipients_read` | generic | |

## People and signup forms

| Action (where) | Route / function | Paired MCP | Builtin | Page tool | Why absent |
| --- | --- | --- | --- | --- | --- |
| A record's Newsletters section: consent, suppressions (`NewsletterRecordBlock`) | `GET /records/:recordId`, consent write, `DELETE /suppressions/:id` | `nessie_newsletter_record_get`, `nessie_newsletter_record_consent_set`, `nessie_newsletter_suppression_remove` | — | generic | Gap for builtins |
| Send a newsletter to this list (contact list header) | opens New campaign with the list | `nessie_newsletter_campaign_create` with `listId` | `newsletter_campaign_create` with `listId` | generic | |
| Signup forms: list, open with embed code, CRM properties, create, change fields/consent/challenge, delete (`signup/`) | signup form routes | `nessie_newsletter_signup_form_list`, `_get`, `_properties`, `_create`, `_update`, `_delete` | — | generic | Gap for builtins |
| Signups: list, resend confirmation, remove (`SignupsTab`) | signup routes | `nessie_newsletter_signup_list`, `nessie_newsletter_signup_resend` (`clients_send`), `nessie_newsletter_signup_delete` | — | generic | Deliberate for resend (it sends); gap for list and remove |
| Copy the embed snippet (`SignupEmbedTab`) | the browser clipboard | `embedCode` in `nessie_newsletter_signup_form_get` | — | generic | The clipboard is the person's |

The public subscribe and unsubscribe pages are a recipient's, not a team
member's, and have no agent door.
