# FullSend app discovery evidence — 7 October 2026

Production UI observations through the authenticated Nessie integrated browser.
These are manual doorway checks, not successful agent discovery or execution.
No connection, credential, permission or external record was changed.

## Catalogue and existing accounts

Admin → Apps → All apps is reachable. Its loaded counters showed 9,059 catalogue
entries and five installed apps. Searching Linear returned six results, with
Linear itself and its description ahead of incidental tag matches.

| Installed app | Visible state | Limit of this observation |
| --- | --- | --- |
| Linear | Connected; one account; 67 capabilities; used by Personal Assistant | Accounts says Just me, connected 2026-09-01. No operation was executed. |
| DeepCRM | Connected; one account | Does not prove any customer record was read or written. |
| Deep Water | Connected; one account | Does not prove a research handoff; the separate DeepWater test failed before provider acceptance. |
| KiloSupport | Two connected accounts; 142 capabilities | Individual account scope and executable grants still need inspection. |
| com.gitlab/mcp | Connection error; Retry offered | No retry or credential change performed. |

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

Every operation below is **NOT_RUN** through Nessie. Names come from that exact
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
