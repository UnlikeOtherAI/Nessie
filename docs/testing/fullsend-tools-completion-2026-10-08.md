# FullSend tools and app completion ledger — 8 October 2026

This is an evidence and trial-boundary audit, not a claim that every installed tool
has run. The [static registry ledger](fullsend-tool-coverage-2026-10-07.md#static-built-ins)
records each built-in's receipt status, role and conservative trial boundary.
It now includes the two current-thread reminder controls. A catalogue entry is discoverable only in
an admitted run and can still be withheld by selected-team, requester,
private-source, grant, live-turn or connection checks. `NOT_RUN` means no
production execution receipt; a unit/database fixture does not promote it.
The 7 October [app inventory](fullsend-apps-evidence-2026-10-07.md) is the source
for the two cached connected-app name lists below. No business record or
production connection was changed during this source audit.

## Completion disposition

### Availability is not execution

The static registry has 265 current definitions: 260 conversational built-ins,
four workflow-only operations and one non-callable capability grant. The ledger
has a 266th row for the discovery gateway. In the five actual trial agents'
configuration, the initial 240 `NOT_RUN` definition rows divided into 127
blocked by role or explicit grant, four workflow-only, one non-callable grant,
and 108 baseline conversational candidates. This is a source and admission
predicate audit, **not** a model-discoverability or successful-execution count.
An operation can be eligible in source yet remain unseen by the model or fail
fresh selected-team, requester, private-author or destination checks at call
time. Conversely, a blocked operation should not be forced into a trial just
to improve an inventory total.

The root evidence reconciliation in `20ae9939d` and `1423ca504` moved two memory and three sheet
rows from `NOT_RUN` to their individually supported `PASS` or `PARTIAL`
statuses, initially leaving 235 static `NOT_RUN` rows. A later exact-team
receipt audit found six additional attempted operations and updated each row
with its individual outcome, leaving 229 `NOT_RUN` rows. The audit found 42
distinct recorded operation names since 7 October, including the gateway and
connected operations; that count is not 42 successful feature acceptances.
A later native-template trial also exercised conversation creation and listing;
those rows now record the duplicate-work and title-provenance failures, leaving
227 static `NOT_RUN` rows.
That reconciliation belongs in
the [per-operation ledger](fullsend-tool-coverage-2026-10-07.md); this summary
does not promote any other row. FullSend has no configured mailboxes, client
endpoints or specialist rosters for the corresponding cases. Hotel's actual
to-dos do not prove all task families; Market's selected managed context does
not enable unrelated agents or background learning. Connected apps and
computer operations remain conditional on the particular healthy account,
owner grant and live admission described below. These are trial prerequisites,
not evidence that unavailable tools are broken or that their execution passed.

One live FullSend form tab changed its visible team to KiloMayo at an unchanged
FullSend conversation URL and then could not load that team's messages. The
production refresh requests observed nearby cannot be tied to that tab, so
the cause is unproven. A source-consistent cross-tab path exists: admin tabs
share the origin's refresh-cookie family, while each tab retains its own
in-memory `me`; an ordinary UOA refresh deliberately adopts a successor's
verified active team. Another tab's team rotation could therefore surface on
the next refresh. A separate two-tab, same-account/slot fixture must establish
the exact transition and a safe selected-team recovery before this is marked
fixed. Neither a stale local team preference nor a failed FullSend read grants
authority to override the fresh UOA team proof.

| Area | Current evidence | What closes it |
| --- | --- | --- |
| Static built-ins | 266 ledger rows, including the gateway; most remain `NOT_RUN`. `executor_standing_policy_prepare` is a retained legacy descriptor, intentionally unregistered under current ticket-work policy. | Record exact run/tool receipt, persisted readback and appropriate role for each **applicable** ordinary case. Do not manufacture external writes, computer access or internal workflow calls to satisfy an inventory count. |
| Conditional computers | A paired owner machine, reviewed capability revision and exact operation grant are prerequisites. No production computer trial is claimed here. Browser-connected control-plane and human-only promotion verbs are not conversational tools. | A bounded owner-approved machine/read or test-owned coding session, with actual receipt and reload; keep promotion human-only. |
| Managed DeepWater / DeepCRM | Names in the static ledger are conditional. The user reopened one bounded paid DeepWater job: Nessie `16259f3b`, Water `b901…`, completed with 19 sources through the manual composer. The setup-first card and report rendering/download still need proof. FullSend has not selected DeepCRM as team CRM. | Preserve the one-job spending limit and verify the card/report surfaces. The manual composer does not prove any individual agent `mcp_research_*` call; DeepCRM still needs team selection. |
| Linear | 67 cached names on the existing personal instance; three workspace/team/project read attempts were refused before provider dispatch. Saved token was rejected as `invalid_token`. | Accurate Reconnect/OAuth recovery, then an authorized personal-context **read** with returned team/project names. An external test issue write is separate. |
| Sentry | The official HTTP connection subsequently returned real organisations, projects and unresolved issues in `ce9863a2`; correction `97645f64` repeated a read and labelled hypotheses. Both used verified Flash inference without external writes. | The read-only connection case passes. Concise, evidence-bounded output remains partial; see the [live retest](fullsend-production-evaluation-2026-10-07/everyday-retest-2026-10-08.md). Earlier cancelled sign-in attempts remain historical evidence. |
| HubSpot | KiloSupport exposes `hubspot.status` but two calls to it and one `bb.assistant.ask` were refused before dispatch by private-source destination admission. No deal was read. | Identify an actual requester-bound read path that returns deal records, prove exact connection and private-author reach, then read only. Never write, backfill, sync or change HubSpot. KiloSupport status alone does not meet the case. |
| Unconnected Jira / form | The offered Jira catalogue row was not connected, and its earlier no-sign-in copy was inaccurate. Current source renders registry auth as unknown until a protocol probe. Existing card field-level validation has fixtures, while the live empty card used optional fields. | Root reopens the overlay and checks publisher, account audience, unknown authentication and post-probe state; an actual required-field refusal needs a separate live card. Human OAuth may be required. |
| DeepSeek expired credit | A live provider failure was reported by Ledger as HTTP 503 with the message `No usable upstream key configured for deepseek`; Nessie showed a generic overloaded/try-later message. The existing key's credit had expired. | Keep this as a separate provider-failure classification repair after the release: prove an exact typed upstream condition before changing the member copy. Do not parse natural-language provider errors or add a replacement key here. |

### Root-owned, non-destructive live probes

1. **Sentry completed:** the earlier `AUTH_CANCELLED` attempt did not prove login, but the subsequent exact-run receipts above establish real read-only provider access. Do not repeat consent or reconnect merely to close this historical row.
2. In **Apps → All apps → Linear → Accounts**, observe the existing personal account's error state and use its **Reconnect** action. The corrected source treats upstream invalid token as rejected authentication, not network outage or a Nessie-session 401. Follow the actual provider sign-in if offered, then use a private conversation authored by the same person to request team/project names. Record the exact provider read receipt and returned records. A generic `LINEAR_API_KEY` vault card does not connect this OAuth catalogue entry; it was cancelled without entry.
3. For **HubSpot**, inspect the actual connected app and scope first. KiloSupport's `hubspot.status` is a status check, not a deal-list capability; its personal and channel accounts have different disclosure ceilings. If an authorized, same-requester personal read of deals is unavailable, report that as a connection/capability prerequisite instead of routing around the private-source refusal. HubSpot access in this evaluation is strictly read-only: no create/update/delete, backfill, CRM sync, message or credential output.
4. Reopen the **Atlassian Rovo MCP Server** catalogue detail, choose **Connect for you** and inspect the review without completing an unsolicited installation. The publisher and unverified status must be visible; a registry default `none` must no longer be stated as no sign-in. If the protocol prompts OAuth, a human must complete the provider's own consent. In the existing card flow, submit a fixture card with a genuinely required blank field, verify field-level refusal and retained inputs, then submit valid synthetic data; do not count the earlier optional-field response as this test.

## Cached connected-app operation boundaries

The next 209 exact names are cached metadata, not current remote schemas or
provider-granted capability. `READ_CANDIDATE` means the name describes a read;
inspect its live descriptor and destination before any call. `EXTERNAL_REVIEW`
may create, upload, send, classify, sync, spend or update remote state and needs
an authorized disposable target and explicit review. `DESTRUCTIVE` deletes,
reverts, merges or revokes state and is inapplicable to existing customer data.
All names require a healthy authenticated instance, selected-team scope and
run admission; a private source can enter only a permitted personal account
of its original author. These conservative classifications are test-planning
limits, not grants and not assertions about unseen server implementation.
Linear's three blocked reads did not reach the provider; the exact receipt names
were not recorded in this ledger, so individual read rows remain `NOT_RUN`.
KiloSupport's `hubspot.status` (two attempts) and `bb.assistant.ask` (one)
were explicitly blocked before dispatch; all other KiloSupport rows remain
`NOT_RUN`.

### Linear personal connection — 67 cached names

| Operation | Trial boundary | Production execution |
| --- | --- | --- |
| `get_attachment` | READ_CANDIDATE | NOT_RUN |
| `prepare_attachment_upload` | EXTERNAL_REVIEW | NOT_RUN |
| `create_attachment_from_upload` | EXTERNAL_REVIEW | NOT_RUN |
| `create_attachment` | EXTERNAL_REVIEW | NOT_RUN |
| `delete_attachment` | DESTRUCTIVE | NOT_RUN |
| `list_agent_skills` | READ_CANDIDATE | NOT_RUN |
| `get_agent_skill` | READ_CANDIDATE | NOT_RUN |
| `list_comments` | READ_CANDIDATE | NOT_RUN |
| `save_comment` | EXTERNAL_REVIEW | NOT_RUN |
| `delete_comment` | DESTRUCTIVE | NOT_RUN |
| `list_cycles` | READ_CANDIDATE | NOT_RUN |
| `get_document` | READ_CANDIDATE | NOT_RUN |
| `list_documents` | READ_CANDIDATE | NOT_RUN |
| `save_document` | EXTERNAL_REVIEW | NOT_RUN |
| `extract_images` | READ_CANDIDATE | NOT_RUN |
| `get_issue` | READ_CANDIDATE | NOT_RUN |
| `list_issues` | READ_CANDIDATE | NOT_RUN |
| `save_issue` | EXTERNAL_REVIEW | NOT_RUN |
| `list_issue_statuses` | READ_CANDIDATE | NOT_RUN |
| `get_issue_status` | READ_CANDIDATE | NOT_RUN |
| `list_issue_labels` | READ_CANDIDATE | NOT_RUN |
| `create_issue_label` | EXTERNAL_REVIEW | NOT_RUN |
| `list_projects` | READ_CANDIDATE | NOT_RUN |
| `get_project` | READ_CANDIDATE | NOT_RUN |
| `save_project` | EXTERNAL_REVIEW | NOT_RUN |
| `list_project_labels` | READ_CANDIDATE | NOT_RUN |
| `list_release_pipelines` | READ_CANDIDATE | NOT_RUN |
| `list_releases` | READ_CANDIDATE | NOT_RUN |
| `get_release` | READ_CANDIDATE | NOT_RUN |
| `save_release` | EXTERNAL_REVIEW | NOT_RUN |
| `list_release_notes` | READ_CANDIDATE | NOT_RUN |
| `get_release_note` | READ_CANDIDATE | NOT_RUN |
| `save_release_note` | EXTERNAL_REVIEW | NOT_RUN |
| `get_diff` | READ_CANDIDATE | NOT_RUN |
| `list_diffs` | READ_CANDIDATE | NOT_RUN |
| `get_diff_threads` | READ_CANDIDATE | NOT_RUN |
| `save_diff_comment` | EXTERNAL_REVIEW | NOT_RUN |
| `resolve_diff_thread` | EXTERNAL_REVIEW | NOT_RUN |
| `delete_diff_comment` | DESTRUCTIVE | NOT_RUN |
| `submit_diff_review` | EXTERNAL_REVIEW | NOT_RUN |
| `merge_diff` | DESTRUCTIVE | NOT_RUN |
| `share_issue` | EXTERNAL_REVIEW | NOT_RUN |
| `unshare_issue` | DESTRUCTIVE | NOT_RUN |
| `list_milestones` | READ_CANDIDATE | NOT_RUN |
| `get_milestone` | READ_CANDIDATE | NOT_RUN |
| `save_milestone` | EXTERNAL_REVIEW | NOT_RUN |
| `list_teams` | READ_CANDIDATE | NOT_RUN |
| `get_team` | READ_CANDIDATE | NOT_RUN |
| `list_templates` | READ_CANDIDATE | NOT_RUN |
| `get_template` | READ_CANDIDATE | NOT_RUN |
| `list_users` | READ_CANDIDATE | NOT_RUN |
| `get_user` | READ_CANDIDATE | NOT_RUN |
| `get_workspace` | READ_CANDIDATE | NOT_RUN |
| `search_documentation` | READ_CANDIDATE | NOT_RUN |
| `list_customers` | READ_CANDIDATE | NOT_RUN |
| `save_customer` | EXTERNAL_REVIEW | NOT_RUN |
| `delete_customer` | DESTRUCTIVE | NOT_RUN |
| `save_customer_need` | EXTERNAL_REVIEW | NOT_RUN |
| `delete_customer_need` | DESTRUCTIVE | NOT_RUN |
| `list_initiatives` | READ_CANDIDATE | NOT_RUN |
| `get_initiative` | READ_CANDIDATE | NOT_RUN |
| `save_initiative` | EXTERNAL_REVIEW | NOT_RUN |
| `list_initiative_labels` | READ_CANDIDATE | NOT_RUN |
| `create_initiative_label` | EXTERNAL_REVIEW | NOT_RUN |
| `get_status_updates` | READ_CANDIDATE | NOT_RUN |
| `save_status_update` | EXTERNAL_REVIEW | NOT_RUN |
| `delete_status_update` | DESTRUCTIVE | NOT_RUN |

### KiloSupport connections — 142 cached names

`hubspot.status` cannot replace a deal-list read. `bb.assistant.ask` may run a
separate support assistant, so it is an external review boundary, not a passive
HubSpot query. Neither attempted operation reached the provider.

| Operation | Trial boundary | Production execution |
| --- | --- | --- |
| `backfill.contact` | EXTERNAL_REVIEW | NOT_RUN |
| `backfill.indexerCaughtUp` | READ_CANDIDATE | NOT_RUN |
| `backfill.reconcile` | EXTERNAL_REVIEW | NOT_RUN |
| `backfill.start` | EXTERNAL_REVIEW | NOT_RUN |
| `backfill.status` | READ_CANDIDATE | NOT_RUN |
| `bb.assistant.ask` | EXTERNAL_REVIEW | BLOCKED_BEFORE_DISPATCH |
| `config.live.get` | READ_CANDIDATE | NOT_RUN |
| `config.live.history` | READ_CANDIDATE | NOT_RUN |
| `config.live.list` | READ_CANDIDATE | NOT_RUN |
| `config.live.set` | EXTERNAL_REVIEW | NOT_RUN |
| `conversation.aiMode.set` | EXTERNAL_REVIEW | NOT_RUN |
| `conversation.autoSend.listEnabled` | READ_CANDIDATE | NOT_RUN |
| `conversation.autoSend.set` | EXTERNAL_REVIEW | NOT_RUN |
| `conversation.brief.refresh` | EXTERNAL_REVIEW | NOT_RUN |
| `conversation.brief.setNote` | EXTERNAL_REVIEW | NOT_RUN |
| `conversation.contacts.list` | READ_CANDIDATE | NOT_RUN |
| `conversation.contacts.setPermissions` | EXTERNAL_REVIEW | NOT_RUN |
| `conversation.drafts.failures` | READ_CANDIDATE | NOT_RUN |
| `conversation.drafts.retry` | EXTERNAL_REVIEW | NOT_RUN |
| `conversation.drafts.retryBefore` | EXTERNAL_REVIEW | NOT_RUN |
| `conversation.identity.confirm` | EXTERNAL_REVIEW | NOT_RUN |
| `conversation.identity.refresh` | EXTERNAL_REVIEW | NOT_RUN |
| `conversation.identity.reopen` | EXTERNAL_REVIEW | NOT_RUN |
| `conversation.media.reprocess` | EXTERNAL_REVIEW | NOT_RUN |
| `conversation.messages.send` | EXTERNAL_REVIEW | NOT_RUN |
| `conversation.state.get` | READ_CANDIDATE | NOT_RUN |
| `conversation.thread.get` | READ_CANDIDATE | NOT_RUN |
| `conversation.thread.page` | READ_CANDIDATE | NOT_RUN |
| `conversation.thread.syncCurrent` | EXTERNAL_REVIEW | NOT_RUN |
| `eval.recent` | READ_CANDIDATE | NOT_RUN |
| `eval.run` | EXTERNAL_REVIEW | NOT_RUN |
| `eval.run.samples` | READ_CANDIDATE | NOT_RUN |
| `feedback.clusterer.run` | EXTERNAL_REVIEW | NOT_RUN |
| `feedback.rate` | EXTERNAL_REVIEW | NOT_RUN |
| `gpflow.cases.get` | READ_CANDIDATE | NOT_RUN |
| `gpflow.cases.list` | READ_CANDIDATE | NOT_RUN |
| `gpflow.tasks.resolve` | EXTERNAL_REVIEW | NOT_RUN |
| `hermes.sessions.create` | EXTERNAL_REVIEW | NOT_RUN |
| `hermes.sessions.get` | READ_CANDIDATE | NOT_RUN |
| `hermes.sessions.list` | READ_CANDIDATE | NOT_RUN |
| `hermes.sessions.sendMessage` | EXTERNAL_REVIEW | NOT_RUN |
| `hubspot.status` | READ_CANDIDATE | BLOCKED_BEFORE_DISPATCH |
| `intelligence.customers.authorisedContacts.save` | EXTERNAL_REVIEW | NOT_RUN |
| `intelligence.customers.create` | EXTERNAL_REVIEW | NOT_RUN |
| `intelligence.customers.get` | READ_CANDIDATE | NOT_RUN |
| `intelligence.customers.list` | READ_CANDIDATE | NOT_RUN |
| `intelligence.customers.menu.import` | EXTERNAL_REVIEW | NOT_RUN |
| `intelligence.customers.menu.import.retry` | EXTERNAL_REVIEW | NOT_RUN |
| `intelligence.customers.menu.imports.list` | READ_CANDIDATE | NOT_RUN |
| `intelligence.customers.menu.refresh` | EXTERNAL_REVIEW | NOT_RUN |
| `intelligence.customers.menu.save` | EXTERNAL_REVIEW | NOT_RUN |
| `intelligence.customers.peers.deepDive` | EXTERNAL_REVIEW | NOT_RUN |
| `intelligence.customers.run` | EXTERNAL_REVIEW | NOT_RUN |
| `intelligence.customers.runs.list` | READ_CANDIDATE | NOT_RUN |
| `intelligence.customers.scanHistory.list` | READ_CANDIDATE | NOT_RUN |
| `intelligence.customers.source.get` | READ_CANDIDATE | NOT_RUN |
| `intelligence.customers.state.get` | READ_CANDIDATE | NOT_RUN |
| `intelligence.customers.update` | EXTERNAL_REVIEW | NOT_RUN |
| `intelligence.photos.feedback` | EXTERNAL_REVIEW | NOT_RUN |
| `intelligence.sources.list` | READ_CANDIDATE | NOT_RUN |
| `jobs.avatarSync.run` | EXTERNAL_REVIEW | NOT_RUN |
| `jobs.cronRuns.list` | READ_CANDIDATE | NOT_RUN |
| `jobs.refreshBriefs.run` | EXTERNAL_REVIEW | NOT_RUN |
| `lessons.decay.run` | EXTERNAL_REVIEW | NOT_RUN |
| `lessons.embedSweep.run` | EXTERNAL_REVIEW | NOT_RUN |
| `lessons.extraction.run` | EXTERNAL_REVIEW | NOT_RUN |
| `lessons.list` | READ_CANDIDATE | NOT_RUN |
| `lessons.review` | EXTERNAL_REVIEW | NOT_RUN |
| `loop.health` | READ_CANDIDATE | NOT_RUN |
| `media.get` | READ_CANDIDATE | NOT_RUN |
| `memory.get` | READ_CANDIDATE | NOT_RUN |
| `memory.search` | READ_CANDIDATE | NOT_RUN |
| `memory.stats` | READ_CANDIDATE | NOT_RUN |
| `mirror.contacts.get` | READ_CANDIDATE | NOT_RUN |
| `mirror.contacts.list` | READ_CANDIDATE | NOT_RUN |
| `mirror.messages.list` | READ_CANDIDATE | NOT_RUN |
| `mirror.suggestions.list` | READ_CANDIDATE | NOT_RUN |
| `ops.health` | READ_CANDIDATE | NOT_RUN |
| `ops.latency.report` | READ_CANDIDATE | NOT_RUN |
| `outcomes.classify` | EXTERNAL_REVIEW | NOT_RUN |
| `outcomes.get` | READ_CANDIDATE | NOT_RUN |
| `outcomes.list` | READ_CANDIDATE | NOT_RUN |
| `outcomes.stats` | READ_CANDIDATE | NOT_RUN |
| `portal.pull` | EXTERNAL_REVIEW | NOT_RUN |
| `portal.search` | READ_CANDIDATE | NOT_RUN |
| `procedures.list` | READ_CANDIDATE | NOT_RUN |
| `procedures.markOutdated` | EXTERNAL_REVIEW | NOT_RUN |
| `procedures.materialize` | EXTERNAL_REVIEW | NOT_RUN |
| `procedures.read` | READ_CANDIDATE | NOT_RUN |
| `procedures.search` | READ_CANDIDATE | NOT_RUN |
| `procedures.upsert` | EXTERNAL_REVIEW | NOT_RUN |
| `procedures.verify` | EXTERNAL_REVIEW | NOT_RUN |
| `product-knowledge.pull` | EXTERNAL_REVIEW | NOT_RUN |
| `product-knowledge.read` | READ_CANDIDATE | NOT_RUN |
| `product-knowledge.search` | READ_CANDIDATE | NOT_RUN |
| `rate.apps.list` | READ_CANDIDATE | NOT_RUN |
| `rate.clients.list` | READ_CANDIDATE | NOT_RUN |
| `review.applyFinding` | EXTERNAL_REVIEW | NOT_RUN |
| `review.completeRun` | EXTERNAL_REVIEW | NOT_RUN |
| `review.findings` | READ_CANDIDATE | NOT_RUN |
| `review.get` | READ_CANDIDATE | NOT_RUN |
| `review.list` | READ_CANDIDATE | NOT_RUN |
| `review.recordFinding` | EXTERNAL_REVIEW | NOT_RUN |
| `review.revertFinding` | DESTRUCTIVE | NOT_RUN |
| `review.startRun` | EXTERNAL_REVIEW | NOT_RUN |
| `sharpgrid.catalogue` | READ_CANDIDATE | NOT_RUN |
| `sharpgrid.facets` | READ_CANDIDATE | NOT_RUN |
| `sharpgrid.outlets.addProspect` | EXTERNAL_REVIEW | NOT_RUN |
| `sharpgrid.outlets.browse` | READ_CANDIDATE | NOT_RUN |
| `supportFiles.list` | READ_CANDIDATE | NOT_RUN |
| `supportFiles.search` | READ_CANDIDATE | NOT_RUN |
| `supportFiles.upload` | EXTERNAL_REVIEW | NOT_RUN |
| `todos.complete` | EXTERNAL_REVIEW | NOT_RUN |
| `todos.createLinearIssue` | EXTERNAL_REVIEW | NOT_RUN |
| `todos.decide` | EXTERNAL_REVIEW | NOT_RUN |
| `todos.list` | READ_CANDIDATE | NOT_RUN |
| `todos.retryDeep` | EXTERNAL_REVIEW | NOT_RUN |
| `tracks.classify` | EXTERNAL_REVIEW | NOT_RUN |
| `tracks.get` | READ_CANDIDATE | NOT_RUN |
| `tracks.list` | READ_CANDIDATE | NOT_RUN |
| `tracks.stats` | READ_CANDIDATE | NOT_RUN |
| `wiki.documents.assist` | EXTERNAL_REVIEW | NOT_RUN |
| `wiki.documents.delete` | DESTRUCTIVE | NOT_RUN |
| `wiki.documents.handoffToHermes` | EXTERNAL_REVIEW | NOT_RUN |
| `wiki.documents.history` | READ_CANDIDATE | NOT_RUN |
| `wiki.documents.list` | READ_CANDIDATE | NOT_RUN |
| `wiki.documents.read` | READ_CANDIDATE | NOT_RUN |
| `wiki.documents.readAt` | READ_CANDIDATE | NOT_RUN |
| `wiki.documents.search` | READ_CANDIDATE | NOT_RUN |
| `wiki.documents.upsert` | EXTERNAL_REVIEW | NOT_RUN |
| `wiki.list` | READ_CANDIDATE | NOT_RUN |
| `wiki.markOutdated` | EXTERNAL_REVIEW | NOT_RUN |
| `wiki.pull` | EXTERNAL_REVIEW | NOT_RUN |
| `wiki.read` | READ_CANDIDATE | NOT_RUN |
| `wiki.search` | READ_CANDIDATE | NOT_RUN |
| `wiki.upsert` | EXTERNAL_REVIEW | NOT_RUN |
| `workspace.channels.list` | READ_CANDIDATE | NOT_RUN |
| `workspace.closingNotes.list` | READ_CANDIDATE | NOT_RUN |
| `workspace.customFields.list` | READ_CANDIDATE | NOT_RUN |
| `workspace.refresh` | EXTERNAL_REVIEW | NOT_RUN |
| `workspace.users.get` | READ_CANDIDATE | NOT_RUN |
| `workspace.users.list` | READ_CANDIDATE | NOT_RUN |

## Source and evidence limits

The Sentry-shaped discovery regression exercises a typed HTTP POST 401 with
RFC 9728 metadata while the legacy SSE GET returns 405. It proves selection of
HTTP/OAuth in a controlled fixture, not that the existing production credential
is valid. The current inventory regression proves retired standing-policy
preparation cannot be loaded from the catalogue; its older direct-handler
fixture does not make it a supported conversational operation. The earlier
App transport and auth fixtures cover saved method,
accurate rejection and the masked credential route, not external sign-in.
Actual production methods, OAuth completion, provider reads and UI validation
remain root-owned live probes. Any prompt/tool-guidance wording is owned by the
orchestrator; this ledger does not change model instructions.
