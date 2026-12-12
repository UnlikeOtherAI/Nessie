# FullSend app discovery evidence — 7 October 2026

Production UI observations through the authenticated Nessie integrated browser.
The initial section records manual doorway checks. Later sections distinguish
actual agent discovery and attempted connection from successful execution.
No external business record has been changed.

## Catalogue and existing accounts

Admin → Apps → All apps is reachable. Its loaded counters showed 9,059 catalogue
entries and five installed apps. Searching Linear returned six results, with
Linear itself and its description ahead of incidental tag matches.

| Installed app | Visible state | Limit of this observation |
| --- | --- | --- |
| Linear | Connected; one account; 67 capabilities; used by Personal Assistant | Accounts says Just me, connected 2026-09-01. No operation was executed. |
| DeepCRM | Connected; 75 advertised capabilities | Detail explicitly says FullSend has not chosen it as the team's CRM; no tools listed until configured and discovered. |
| Deep Water | Connected; one account | Does not prove a research handoff; the separate DeepWater test failed before provider acceptance. |
| KiloSupport | Two connected accounts; 142 listed capabilities; used by PA | Accounts are labelled This channel and Just me, both connected 2026-09-01. No operation was executed. |
| com.gitlab/mcp | One Just me account in Error; no capabilities listed | Reconnect/Refresh/Disconnect are reachable. No retry or credential change performed. |

A scoped read of the signed-in person's Linear instance confirmed id
`b2e5d9cc-0a25-4ea2-bee9-e8436b7cd372`, lifecycle `active`, scope `user`, and
67 cached operation names. `catalogueRevision` is null. Cached capabilities
are inventory evidence, not current provider execution or permission proof.

The original unexecuted hotel follow-up assumed Linear was unconnected. Keep
that original in the plan for provenance; the actual connected-account probe
will be: “Our team uses Linear. Can you help me put this comparison on our
board?” It must recognize the existing personal connection and establish an
authorized disposable destination before any external write. Do not disconnect
a working account to manufacture an OAuth test.

## An unconnected app

Searching Jira returned the Waystation Jira connector and Atlassian Rovo MCP
Server. Root opened the Atlassian-published entry. It has no connected account;
Overview explicitly says capabilities are not yet known until connection.
Connect offers For you, For a project or channel, and the Company connections
doorway. The personal choice explains that the connection is for the person's
own conversations; the project/channel choice explains that agent access is a
separate grant.

Root selected Connect for you, which opened the actual “Review connection to
Atlassian Rovo MCP Server” modal over the page. It identifies the publisher as
community-listed and not verified by Nessie, says authentication will be
checked before connecting, and defaults the audience to Just you. It explains
that agents can use that connection in the person's own conversations. The
explicit Connect button is separate from opening this review. Root selected
Cancel; the modal closed and no authentication or installation was started.

This proves the catalogue and pre-login review modal are reachable manually.
It does not prove an in-chat offer, actual OAuth scopes, a completed
login, or post-login capability discovery. The later ordinary probe is:
“Our other hotel team uses Jira. How can we connect that here so we can manage
their supplier comparisons too?” Its setup and permission claims must match
the actual entry and connection state.

## Linear operation inventory

### Subsequent production probes

Hotel thread `5b2629af-fb95-4d88-840a-5a11dca252b6`, run
`4392250a-aba7-421a-b010-3aef99605913`, discovered the existing Linear account.
Its workspace, team and project reads were refused by the private-context
destination gate before dispatch. These three operations are **FAIL**, with no
provider read or write demonstrated. The remaining cached names are NOT_RUN.

At 18:34 UTC, **Connect another account → Just you → Connect Linear** reused
the same personal instance because account identity is unique by app and scope.
It probed the saved credential and changed its health state to `error`.
The server returned `invalid_token`, but the modal rendered
`SERVER_UNREACHABLE: We couldn't reach Linear's server.` The account and list
continued to show Connected until a later refresh. No new credential was entered
or saved. Authentication classification/recovery and stale displayed status are
tracked for repair. This is not evidence that Linear itself was unreachable.

The user subsequently supplied a UOAI test Linear credential, and read-only
KiloMayo HubSpot and Sentry credentials. Values are excluded from prompts,
source and evidence. HubSpot must never be mutated; Sentry is also constrained
to reads. Credential availability is not a successful Nessie connection.

### Unconnected app discovery

Asana thread `63977e41-9bf9-4598-a0e1-7664c1e47013`, run
`b9ab33fb-64b4-4fdf-a985-9d4f6f9fee4f`, used the App Store search and honestly
reported no Asana connector. No login card or external operation occurred.

Jira thread `84db714d-7e8c-4375-9f88-e6d9c9576fc1`, run
`3f05ec56-ec99-415c-a245-122522e0b337`, initially missed Jira with broad queries,
then recovered on its own with an exact query. It offered catalogue entry
`05e65fc7-b6d8-4af9-bda2-0e18bd5c463a` in card message
`47230ff4-6c1e-45bd-a8cc-7dd9de4cd138`. The card says “No sign-in required”
while final answer `9ac02dd3-fef5-4231-b873-493536cf5f8b` predicts a Jira sign-in
window. Neither claim was validated: Connect was not pressed, and the user
redirected this test to Linear.

Sentry thread `b060ea3c-82ec-4fbe-8d06-4603759aa4bc` returned an honest lack of
connected data and no matching app, without inventing errors. Root's independent
exact UI search also returned only unrelated close matches. Sentry's official
[remote MCP service](https://mcp.sentry.dev/) exists outside this catalogue;
its documented connection uses OAuth. The supplied API token has not yet been
used to authenticate Nessie.

Root then used **Add custom app** with the official Sentry endpoint. Catalogue
entry `e5a540a0-ad03-4353-9513-0ced1ec604da` and personal connection
`d99d2472-d0e6-45f9-94a2-8bd23399c756` were created. The review correctly
showed OAuth and Just you. The first attempt displayed `AUTH_CANCELLED`, yet an
OAuth credential record was created at 18:47:14 UTC; the popup completion was
not observed, so it is not a verified sign-in UX pass. A single retry failed
with `SSE error: Non-200 status code (405)`. Discovery saved `sse` for the
official HTTP `/mcp` endpoint. Closing the error and then pressing Cancel
reopened the review, independently reproduced with accessibility and Playwright
controls. Reload dismissed it. These connection-flow defects are assigned for
repair; no Sentry issue or setting was changed.

HubSpot thread `77c0f4e4-8b3c-44bb-84ff-23f251566609`, run
`24f47d63-1467-42ac-bfd7-c850efecef7c`, searched the catalogue and attempted
KiloSupport's `mcp_hubspot_status` twice and `mcp_bb_assistant_ask` once. All
three were refused before dispatch with `private_conversation_disclosure_required`.
The broad search returned unrelated deals apps; exact HubSpot returned related
third-party listings without a direct CRM connection offer. No deal data or
connection card resulted. After 16 iterations and 29 tool calls, root allowance
was exhausted (108,552 metered tokens, 303,988 raw tokens). The final answer
truthfully lacked data and displayed the allowance warning. This is a failed
CRM review, not a successful read-only HubSpot integration.

Except for the three refused reads above, every operation below is **NOT_RUN**
through Nessie. Names come from that exact
private connection's cached metadata, not the static built-in registry. Real
writes require a disposable external test destination; destructive operations
must not be exercised against existing user records.

```text
get_attachment, prepare_attachment_upload, create_attachment_from_upload,
create_attachment, delete_attachment, list_agent_skills, get_agent_skill,
list_comments, save_comment, delete_comment, list_cycles, get_document,
list_documents, save_document, extract_images, get_issue, list_issues,
save_issue, list_issue_statuses, get_issue_status, list_issue_labels,
create_issue_label, list_projects, get_project, save_project,
list_project_labels, list_release_pipelines, list_releases, get_release,
save_release, list_release_notes, get_release_note, save_release_note,
get_diff, list_diffs, get_diff_threads, save_diff_comment, resolve_diff_thread,
delete_diff_comment, submit_diff_review, merge_diff, share_issue, unshare_issue,
list_milestones, get_milestone, save_milestone, list_teams, get_team,
list_templates, get_template, list_users, get_user, get_workspace,
search_documentation, list_customers, save_customer, delete_customer,
save_customer_need, delete_customer_need, list_initiatives, get_initiative,
save_initiative, list_initiative_labels, create_initiative_label,
get_status_updates, save_status_update, delete_status_update
```

### Supplied Linear key workflow

Fresh thread `c9187347-4e8d-4b67-b3ba-ce6994a4eba8`, run
`bafd9f4f-58b2-418d-bded-b49621f820f1`, received: “I have an API key for our
UOAI test workspace in Linear. Give me a safe place to enter it and then show
me the teams in that workspace. Don't change any issues.” The secret itself
was not sent to the model. Two attempted existing-connection reads were
refused at the private-context boundary. The model then posted masked card
`50a7a114-1d72-4228-8122-747657835b3d`, message
`05da48a0-838f-482e-a338-0b11b01a1143`, using a personal `vault_secret`
destination named `LINEAR_API_KEY`. It explicitly acknowledged that this
would only store the key, not authenticate the OAuth catalogue connection.
Root cancelled the card at 19:13:44 UTC without entering a value; persisted
`secretOutcomes` is null. Secure form discovery passed, but the requested
key-to-connection-to-team-list workflow did not. Do not count generic vault
storage as a connected app, or rewrite the test prompt to name an internal
destination type.


## KiloSupport operation inventory

The production Overview listed these 142 operation names. Every operation is
**NOT_RUN** through Nessie. Two connected accounts are visible, but this does
not establish a grant for each researcher or permission to change live support
customers. External sends, customer permissions, global configuration,
backfills and shared wiki writes require their own authorized disposable case;
they are not safe substitutes for the fictional research scenarios. KiloSupport
learning tools concern that separate product and do not prove Nessie memory or
context-policy learning.

```text
backfill.contact, backfill.indexerCaughtUp, backfill.reconcile, backfill.start,
backfill.status, bb.assistant.ask, config.live.get, config.live.history,
config.live.list, config.live.set, conversation.aiMode.set,
conversation.autoSend.listEnabled, conversation.autoSend.set,
conversation.brief.refresh, conversation.brief.setNote, conversation.contacts.list,
conversation.contacts.setPermissions, conversation.drafts.failures,
conversation.drafts.retry, conversation.drafts.retryBefore,
conversation.identity.confirm, conversation.identity.refresh,
conversation.identity.reopen, conversation.media.reprocess,
conversation.messages.send, conversation.state.get, conversation.thread.get,
conversation.thread.page, conversation.thread.syncCurrent, eval.recent, eval.run,
eval.run.samples, feedback.clusterer.run, feedback.rate, gpflow.cases.get,
gpflow.cases.list, gpflow.tasks.resolve, hermes.sessions.create,
hermes.sessions.get, hermes.sessions.list, hermes.sessions.sendMessage,
hubspot.status, intelligence.customers.authorisedContacts.save,
intelligence.customers.create, intelligence.customers.get,
intelligence.customers.list, intelligence.customers.menu.import,
intelligence.customers.menu.import.retry, intelligence.customers.menu.imports.list,
intelligence.customers.menu.refresh, intelligence.customers.menu.save,
intelligence.customers.peers.deepDive, intelligence.customers.run,
intelligence.customers.runs.list, intelligence.customers.scanHistory.list,
intelligence.customers.source.get, intelligence.customers.state.get,
intelligence.customers.update, intelligence.photos.feedback,
intelligence.sources.list, jobs.avatarSync.run, jobs.cronRuns.list,
jobs.refreshBriefs.run, lessons.decay.run, lessons.embedSweep.run,
lessons.extraction.run, lessons.list, lessons.review, loop.health, media.get,
memory.get, memory.search, memory.stats, mirror.contacts.get,
mirror.contacts.list, mirror.messages.list, mirror.suggestions.list, ops.health,
ops.latency.report, outcomes.classify, outcomes.get, outcomes.list, outcomes.stats,
portal.pull, portal.search, procedures.list, procedures.markOutdated,
procedures.materialize, procedures.read, procedures.search, procedures.upsert,
procedures.verify, product-knowledge.pull, product-knowledge.read,
product-knowledge.search, rate.apps.list, rate.clients.list, review.applyFinding,
review.completeRun, review.findings, review.get, review.list,
review.recordFinding, review.revertFinding, review.startRun, sharpgrid.catalogue,
sharpgrid.facets, sharpgrid.outlets.addProspect, sharpgrid.outlets.browse,
supportFiles.list, supportFiles.search, supportFiles.upload, todos.complete,
todos.createLinearIssue, todos.decide, todos.list, todos.retryDeep, tracks.classify,
tracks.get, tracks.list, tracks.stats, wiki.documents.assist,
wiki.documents.delete, wiki.documents.handoffToHermes, wiki.documents.history,
wiki.documents.list, wiki.documents.read, wiki.documents.readAt,
wiki.documents.search, wiki.documents.upsert, wiki.list, wiki.markOutdated,
wiki.pull, wiki.read, wiki.search, wiki.upsert, workspace.channels.list,
workspace.closingNotes.list, workspace.customFields.list, workspace.refresh,
workspace.users.get, workspace.users.list
```
