# Disclosure sink audit: builtin reads

Every builtin read that puts content in a run's window feeds the run's
`ConsumedSourceSink` before the content reaches the model; an empty basis
means unrestricted, so a missing record publishes to the whole room
([disclosure boundaries](../standards/disclosure-boundaries.md)). This is the
audit of the builtin reads, taken for ontology step 4 ("every run-facing read
takes the sink"). It lists how each family records, the reads that did not,
and the reads that are exempt.

## Reads that recorded nothing, now fixed

| Tool | Returned | Now records |
| --- | --- | --- |
| `email_account_list` | the person's connected Google/Microsoft addresses, sync state and the mailboxes they manage, with the agents that may use them | `user:<person>`, before the lookup, also for an empty list (`pa-tools/email-accounts.ts`) |
| `executor_list` | the computers the person may use | `user:<person>`, before the lookup (`pa-tools/executors.ts`) |
| `executor_inspect` | one computer, who may use it and its local policy proposals | the same |

The pins are `worker/test/email-account-tools.test.ts` and
`worker/src/run/pa-tools/executors.test.ts`. The new `kb_page_versions` read
records the page's space and every version it returns
(`worker/test/db/knowledge-versions.test.ts`).

## Families that record (verified in the handler)

| Family | How |
| --- | --- |
| `kb_search`, `kb_list`, `kb_page_read`, `kb_page_diff`, `kb_page_versions`, `kb_page_presence`, `kb_workbook_read`, `kb_comments_list`, `html_file_read`, `wireframe_package_read` | `recordKnowledgeSpaceRead` and `recordPageVersionRead` / `recordKnowledgeVersionRead` |
| `sheet_*` | `openSpreadsheetPage` |
| `table_*` | `table-disclosure.ts` |
| `ticket_*` reads, `ticket_search*` | `recordProjectRead` |
| `message_search`, `message_history`, `channel_*`, `channels_*` inbox | `recordMessageChannelRead`, `recordChannelDirectoryRead` |
| `clients_*` reads | `stampClientsRead` |
| newsletter reads | `stampNewsletterRead` |
| Google, Microsoft 365, Slack, mailbox and calendar reads | `recordGoogleRead`, `recordMicrosoftRead`, the mailbox basis |
| `account_connections_list`, `agent_design_discover` | `user` scope |
| `dev_thread_*`, outcome-job and goal reads | the authority step adds the scopes |
| memory reads, `attachment_*`, skills, DeepCRM, MCP connectors, executor `mcp.*` | their own writers (see the disclosure standard) |

## Exempt, with the reason

| Tool | Why |
| --- | --- |
| `web_fetch`, `web_search`, `flight_search`, `document_read`, `app_search`, `agent_tool_catalog` | public or catalogue content, no person's data |
| `people_search` | the team roster, readable by every member of the team the destination belongs to |
| `connector_list`, `connector_discover`, `connector_library_search`, `connector_test` | connector metadata of the team |
| `file_read`, `file_glob` | the run's own sandbox |
| `list_check_back_ins` | reminders of the conversation it is asked in |

## Open: needs a decision, not a record call

- `dashboard_list`, `dashboard_source_list`, `dashboard_read` (titles and
  latest rows): dashboards are granted per dashboard, and the basis
  vocabulary has no dashboard audience. `dashboard_read` records each widget
  source's own access basis; the dashboard's grant audience is not recorded.
- `workflow_list`, `workflow_run_status`, `agent_tool_access_inspect`: gated to
  organisation admins; the vocabulary has no admin audience.
