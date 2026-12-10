# MCP section audit, part B: Finance and Clients

> Raw research input, written by a Sonnet subagent on 2026-12-10 for the MCP refactor design. Not verified line by line; treat claims as leads.

I read the MCP schemas through `nessie_tool_section_get` and the MCP tool source under `api/src/mcp/tools/`. I only skimmed the builtin side, so builtin gaps below are inferred from tool ids. Everything was read-only, and I ran no tool through the runners.

## 1. Section tables

Paths below are under `api/src/mcp/tools/`. Section definitions are in `api/src/mcp/tool-sections.ts`.

### finance (78; read 54, write 23, delete 1) — `tool-sections.ts:159`

| Aspect | Finding |
|---|---|
| Kinds | Cash book (accounts, transactions, receipts, suppliers, reconciliation, schedules), classification, supplier bills, reporting and rates, invoice drafts, issued documents, settlements, disputes, ledger, issuer. |
| Search, list, get | `cash_list` is one multiplexed read over about 8 areas (`finance-cash.ts`). `client_search`, `draft_list` and `document_list` exist. |
| History | Receipt history, `ledger_event_list`. |
| Person-only | Every money effect is a `*_propose` tool. The person decides in Finance, and `handoff_get` and `operation_list` give the page. |
| Missing | No cross-record search across receipts, bills and invoices. Nothing lists open proposals (only `proposal_get` by id). |
| Builtin | No `finance_*` builtin id exists. The Finance side is MCP only. |
| Good description | `nessie_finance_overview`, `finance-overview.ts:162`: "Start here: the selected team's cash balances, the invoice ledger id and what this connection may read…" |
| Weak description | `nessie_finance_books_get`: "Get the current saved connection version and ownership generation…". It does not say what it is for. |

### clients-inbox (42; read 18, write 24) — `tool-sections.ts:189`

| Aspect | Finding |
|---|---|
| Kinds | Conversations, streams, messages, notes, sender view, tickets from a conversation, CRM suggestions, translation, saved replies, sales stages, dashboard overview. |
| Search, list, get | `conversation_list` filters by channel, assignee, stage, state, search and contactId (`clients-conversations.ts:66`). `conversation_get` pages older messages by cursor (`:129`). |
| History | Message paging only. There is no conversation audit trail. |
| Person-only | Approvals are read here (`draft_approval_get`, `proposal_review`) and decided in the app via a reviewPath. |
| Missing | The CRM stage is set per stream (`sales_stage_update`), but the list filters by a stage string. There is no read of the people or businesses a conversation links to. |
| Builtin | `clients_list`, `clients_read`, `clients_reply`, `clients_text`, `clients_handover`, `clients_ask`. They have no ticket-draft, translation or saved-reply equivalent. |
| Good description | `conversation_get`: "To reply, use a stream id and that stream's `latestCustomerMessageId`…". |
| Weak description | `nessie_clients_assignee_list`: one line, with no mention that it is a prerequisite of `conversation_update`. |

### clients-outbox (32; read 12, write 18, delete 2) — `tool-sections.ts:204`

| Aspect | Finding |
|---|---|
| Kinds | Prepared drafts (email and SMS), versions, tracking, email media, company signature and its fields. |
| Core | `outbox_list` has views, paging, itemId, and history by version (`clients-outbox.ts:125`). `summary` gives counts. |
| Person-only | `email_send` and `sms_send` are write tools. They need `clients_send` and a reviewed revision. |
| Missing | No "create a new draft", only `followup_prepare` for replies (`clients-outbox-review.ts:146`). First contact goes straight to `email_start`, which sends. Signature tools are not outbox concerns. |
| Builtin | `clients_outbox_read`, `clients_message_prepare`, `clients_message_revise`. These are comparable. |
| Good description | `outbox_list`: it explains views, `itemId`-alone and `history`. |
| Weak description | `nessie_clients_outbox_skip`: "Move a draft from To review to Skipped". It does not say when to skip rather than send back. |

### clients-people (85; read 34, write 49, delete 2) — `tool-sections.ts:215`

| Aspect | Finding |
|---|---|
| Kinds | Contacts, identities, merges and suggestions, contact lists, imports (16 tools), CRM catalogue, schema, records, relations, notes, profiles, decisions, tasks, watches. |
| Search, list, get | `contact_list` takes `q` (up to 10 matches) or `listId`. `crm_record_list` takes a query and cursor. |
| History | `crm_timeline_get` and `crm_context_get`. |
| Person-only | The `*_confirm` and `decision_answer` tools. |
| Missing | There is no contact-list read for a record's memberships. There is no record-to-conversations read except via `contact_get`. |
| Builtin | `clients_crm_read`, `clients_record`, `clients_crm_*_write`, `clients_tasks`, `contacts_search`. There are no contact-list, import, merge or suggestion tools. |
| Good description | `nessie_clients_crm_catalog_get`: "Read this team's native CRM objects… Start here, then read an object schema before writing." |
| Weak description | `crm_timeline_get` and `crm_context_get` share one description. Both are built in a loop at `clients-crm.ts:226`. `field_define` and `field_update` also share one (`:151`). |

### clients-campaigns (74; read 30, write 37, delete 7) — `tool-sections.ts:229`

| Aspect | Finding |
|---|---|
| Kinds | Outreach batches, templates, newsletters (campaigns, content, designs, audience, reports), signup forms, contact forms. |
| Core | List, get, recipients list, report. All paged. |
| Person-only | Send and schedule need `clients_send`. Outreach needs review then send. |
| Missing | `newsletter_template_save` and `clients_template_*` are separate vocabularies. Nothing lists the campaigns a contact list has fed. |
| Builtin | Newsletter content and design and `clients_outreach_manage`. No signup forms, contact forms, audience resolve or send tools. |
| Good description | `outreach_review`, `clients-outreach.ts:51`: "Read and freeze the audience… Inspect wording and skip reasons before Send." |
| Weak description | `nessie_contactform_submission_acknowledge`: "Mark a contact form submission as read." |

### clients-channels (47; read 20, write 21, delete 6) — `tool-sections.ts:241`

| Aspect | Finding |
|---|---|
| Kinds | Channels, grants and monitor, channel agents, Meta and mailbox connection, mail-account sync and incoming actions, website chat, services. |
| Core | `channel_get` (`clients-channels.ts:39`), channel lists, activity list and get. |
| Person-only | OAuth consent addresses are handed to the person. |
| Missing | No `channel_list` here, since it lives in `clients-inbox`. Channel health is only readable per channel. |
| Builtin | `clients_workspace_read` and `clients_workspace_change`, `clients_email_account_manage`, `clients_service_*`. Website chat appears covered. |
| Good description | `channel_email_activate`: it states its preconditions. |
| Weak description | `nessie_clients_channel_rename`: it says what it does but not why the shared-mailbox rename matters. |

### clients-phone (47; read 15, write 30, delete 2) — `tool-sections.ts:256`

| Aspect | Finding |
|---|---|
| Kinds | SMS acquisition (countries, eligibility, inventory), applications, payment, number settings, agents, prepaid credit, calls, the person's own telephone profile. |
| Core | `sms_directory` is the one hub read. |
| Person-only | The carrier verification URL, checkout and the profile verification code. |
| Missing | No call-recording or transcript search. `phone_call_list` takes no filters or paging. |
| Builtin | None found. |
| Good description | `sms_number_purchase`: it names the exact precondition (`quoteId`, an approved application) and the retry key. |
| Weak description | `nessie_clients_sms_application_draft` and `_save`: near-identical text that does not say when to choose which. |

## 2. Tool-count pressure

Where tools could collapse without touching person-only gates:

- **finance:** The 12 `*_propose` tools could become one `finance_propose` with an `operation` enum. `operation_list` already catalogues them (`finance-overview.ts:94`).
- **clients-people:** 16 import tools could be about 5. Collapse `import_prepare`, `preview` and `map`. Collapse `execute_next_page` and `retry_row`.
- **clients-campaigns:** 21 `newsletter_*` and 19 signup and contact form tools. Both form types could share one resource tool.
- **clients-phone:** 7 `sms_application_*` tools and 6 `sms_number_*_set` tools.
- **Builtin precedent:** `clients_crm_read` and `clients_tasks` already use `action` enums.
- **Gates:** Keep separate any tool that has a different `effect` or needs `clients_send`. This is why delete and send stay split.

## 3. Cross-section connections an agent cannot follow

1. conversation → ticket works (`conversation_tickets_list`), but ticket → conversation and contact → tickets do not.
2. Conversation → CRM record is only via `conversation_records_list` and `contact_get`. There is no direct record-for-conversation read.
3. Mail attachment → Finance receipt is one-way, through the mail section. A receipt does not name the mail it came from.
4. Newsletter → contact list → records works via `campaign_update` and `contactlist_get`. The members are read in another section, so a campaign's audience is three calls.
5. Finance client → CRM record is `finance_client_search` only. There is no Finance read from a CRM record, or from a conversation to its invoices.
6. Contact → outreach batches works via `outreach_list` and `recordId`. Contact → newsletters is only `newsletter_record_get`.
7. Phone call → conversation or contact is not linked. `phone_call_list` shows none.
8. `channel_list` is in clients-inbox. Channel setup is in clients-channels.

## 4. Ranked gaps

1. No pointer in the finance, phone or import tools to the right order of calls. Only `operation_list` partly does this.
2. No Finance tool lists pending proposals, so a lost proposal id is unrecoverable.
3. No read links invoices or receipts to a CRM record or conversation.
4. `crm_timeline_get` and `crm_context_get` have identical descriptions (`clients-crm.ts:226`).
5. `field_define` and `field_update` are indistinguishable (`clients-crm.ts:151`).
6. No builtin Finance tools.
7. No builtin tools for contact lists, imports, signup forms, contact forms or phone.
8. `phone_call_list` has no filters or paging.
9. Newsletter template tools and Clients template tools are unrelated, with no cross-reference.
10. Many descriptions do not say what comes before or after them. Examples are `assignee_list`, `outbox_skip` and `sms_application_draft` against `_save`.

## 5. Workflows that most need a skill

1. **Contact import:** `import_documents_list` or `import_source_connect` → `import_create` → `import_prepare` → `import_map` → `import_people_list` → `import_choose` → `import_confirm` → `import_execute_next_page` (with the mapping hash) → `import_issues_read`.
2. **CRM profile install:** `crm_profile_status_get` → `crm_profile_review` (proposalHash) → person agrees → `crm_profile_install` → `crm_profile_advance`.
3. **SMS number purchase:** `sms_status` → `sms_countries` → `sms_eligibility` → `sms_application_start` → `application_save` → `document_upload` → `application_submit` → `application_refresh` → `sms_inventory` → `sms_number_purchase` → `payment_status`.
4. **Finance invoice:** `client_search` → `draft_save` → `draft_evidence_list` → `invoice_review` → `document_propose` (prepare) → person approves → `document_pdf_prepare` → `document_mail_review` → `document_mail_propose`.
5. **Finance bill or payment:** `payable_get` → `payable_entries_list` → `payable_propose` → `proposal_get`.
6. **Newsletter:** `campaign_create` → `design_list` and `design_use` or `content_set` → `campaign_update` → `campaign_audience_resolve` (until ready) → `campaign_test_send` → `campaign_send`.
7. **Outreach batch:** `contactlists_list` and `channel_list` → `outreach_create` → `outreach_review` (repeat) → `outreach_send`.
8. **Customer reply:** `conversation_get` (revisions, stream id) → `reply_draft` → `reply_send`. Or `outbox_followup_prepare` → person reviews.
9. **Cash reconcile:** `cash_list` (statements, lines) → `match_list` → `cash_save` match, with a fresh key and `change_get` after a lost reply.
10. **Channel setup:** `mailbox_connect_start` or `meta_connect_start` → person consents → `*_result_get` → `channel_email_add` → `grant_set` → `monitor_set` → `channel_email_activate`.

The skill catalogue should be small: one per section, plus the ten above. For a few call sequences, a Finance or Phone skill would help more than refactoring tool names.
