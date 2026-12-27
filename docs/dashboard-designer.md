# Dashboard Designer

Dashboard Designer is Nessie's `dashboard-designer` global agent. It owns
guided dashboard work: acquire internal or external evidence, model and probe
its data, safely collect an optional token, create or edit a dashboard, and
schedule updates in its shared conversation.

## Home and doorways

The owning surface is a project's **Dashboards** section
(`/projects/:projectId/dashboards`). **Ask Dashboard Designer** creates a
dashboard in that project and opens its designer. Every dashboard's header and
empty state offer **Dashboard Designer**, opening
`/projects/:projectId/dashboards/:dashboardId/designer`.

This is the dashboard's durable shared channel, visible to everyone entitled
to the dashboard, with ordinary message authors, responses, attachments and
streaming. It is hidden from ordinary channel lists and disappears only with
its dashboard. Provisioning, audience and lifecycle are specified in
[dashboard conversations](dashboard-conversations.md). The agent's existing
private global home remains available for general questions; it is no longer
the project's authoring doorway.

`WorkspaceDrawer` owns presentation for any route-owned companion workspace.
On a wide allocated workspace it places a resizable column beside the content;
on a smaller desktop or tablet it uses the existing focus-trapped right Sheet.
Single-column navigation gives the conversation a full screen. The route registry,
shared Back resolver and native screen-bar contract own navigation in all modes.
The content is the ordinary `ChannelWorkspace`, parameterized by the integrated
channel and permanent thread, with no second chat implementation. Resizing persists
the preferred width, and the common draft store retains unsent messages across
Back, Forward and reload.

A dashboard lives in a project, so `dashboard_create` takes a `projectId` and
has no default. The parameter used to be a `home` defaulting to `personal`,
which was private and therefore harmless to guess; a project is an audience, so
the agent asks which one rather than choosing. The same rule decides what it may
show: a source feeds a dashboard only when its verified audience covers that
project, and presenting one into a room is allowed in a channel of the
dashboard's own project — or in this DM, whose only human reader is the person
who asked.

## Connecting an API

The agent can inspect undocumented public APIs, fetch pages, and import scraped
or derived tables using its existing web and HTTP tools. A repeatable HTTPS
JSON-table source uses the dashboard's probe, normalization, credential and
refresh controls. Interactive Browser and DeepWater research use the existing
explicit capability grants; the designer's **Agent** section leads to its normal
Access screen. Its existing Browser switch and research-service doorway allow
organisation administrators to grant or revoke those capabilities while Nessie
continues to manage the designer's identity and instructions. The designer's
Browser view stays in its conversation, which determines the session and audience.
Personal Chrome sign-in import remains a private-home capability and is not offered
inside the public dashboard conversation.
Without Browser,
available HTTP tools can still acquire data.
Source validation, SSRF protections, table shape, refresh and dashboard access
remain the dashboard subsystem's policies. A dashboard never executes source
HTML, scripts or chart-library configuration. See
[agent capabilities](dashboard-agent-capabilities.md) for tool and grant boundaries.

If an API requires a bearer token or named header, the agent first creates the
source, then posts a custom card with a `dashboard_source_credential` secret
destination. On the one claimed card press, the API resolves the current
member's dashboard actor and commits `setSourceCredential` in the card
transaction. Plaintext is never put in a message, card row, audit metadata,
realtime event, model context or tool result; the source keeps only its
write-only credential reference and placement. Dashboard Designer is denied the
plaintext credential tool, so this masked-card path is the only way it can
attach a source secret.

## Widget vocabulary

Dashboard Designer chooses from the same closed widget catalogue that the
editor exposes: number card (`stat`), trend (`timeseries`), breakdown (`bar`),
composition (`donut`), target progress (`gauge`), correlation (`scatter`),
table, and status. It must probe a source before choosing a widget so every
binding names a declared field of the correct type. Number cards may choose one
of the product's fixed Font Awesome Free icon identifiers; they cannot supply an
SVG, CSS class, or arbitrary icon name.

Each kind has a small presentation vocabulary, all of it closed. A number card
can show the change against a comparison column, a sparkline of a numeric
column across the source's rows, an icon and one line of detail. A trend is a
line, an area, or one column per period for counted events. A breakdown of one
measure draws as a ranked list of bars with its labels and values as text. A
table column can draw a short categorical value as a toned chip
(`display: "badge"`, with `tones` mapping the source's own values to a tone) or
a number beside a bar scaled to the column's largest value (`display: "bar"`).
A widget's title can carry a small status chip, and one card can be the
emphasised headline.

Series take their colours from one fixed palette in a fixed order, stepped for
light and dark themes; two or more series always show a legend, and one series
never does because the title already names it. An author picks a tone only
where colour says something about state. The card adapts to the size the
layout gives it: the number and the plot keep their room, and the caption, the
freshness wording and a sparkline's own row give way first, so a small card is
never a clipped one. The rules and tokens are in the
[dashboard widgets standard](standards/dashboard-widgets.md).

Table columns may set `linkTo` to a declared string column containing the
row’s destination. Only absolute HTTP(S) URLs without embedded credentials
become links; missing or unsafe destinations keep the cell as text. Links open
a separate tab without passing a referrer or opener. Unbound URL values remain
text. This renderer is shared by dashboards, expanded tables and embeds.

The agent still cannot pass chart-library configuration, HTML, styling,
or code. The shared schema validates all widget definitions before storage and
again before every renderer receives them.

## Static material and provenance

`dashboard_source_import` creates a self-contained source from JSON, CSV, a
base64-encoded XLSX workbook, extracted document text, or extracted article
text. CSV, workbook rows, and text are bounded before persistence; spreadsheet
formulas are rejected and never evaluated. Document and article text becomes a
line table so its evidence remains visible and auditable rather than being
silently summarized into invented facts.

The original supplied bytes and the resulting normalized dataset are both
immutable FileService attachments. When an agent starts with a conversation
attachment, it supplies `sourceAttachmentId`; the importer re-authorizes that
attachment against the live actor, copies its raw bytes into the dashboard's
retention, and records the source attachment reference. Extracted text is never
mislabelled as the original document. `sourceReference`, canonical URL, and
`provenance` are retained as source claims, not proof that a URL or claim was
verified. Its material row also records parser, digest, normalization loss, and
the run's consumed-source access basis. A direct API upload is private to its
submitting user by default; a source with no verified access basis cannot be
attached or presented.
A dashboard delta can only attach material compatible with its audience. A
source note is rendered in the dashboard workspace, while raw source data
continues to use the normal entitlement-checked widget read path.

## In-conversation presentation

`dashboard_present` writes a normal assistant message with a strict
`dashboardPresentation` pointer: a dashboard id and schema version, never
widget data or a credential. The message component fetches the normal dashboard
detail route for the viewer, so the pointer cannot confer access. It renders the
shared `DashboardCanvas` at a literal CSS scale in the chat card. Selecting the
preview opens the same canvas at its normal size in the URL-owned right-hand
workspace panel (`/channels/:channelId/threads/:threadId/dashboards/:dashboardId`),
never a modal. The conversation remains usable beside it. Mounted cards and the
workspace panel register with one shared dashboard subscription; chat cards load
bounded compact projections, while the workspace remains full fidelity. The
content-free `dashboard.updated` event invalidates the entitled dashboard state,
so reconnects, out-of-order events, and revoked access resolve safely.
A dashboard that is deleted or no longer entitled becomes an unavailable notice,
without exposing its prior data.

## Live edits

The current-page Site Agent can inspect, move and resize visible widgets through
the same `DashboardGrid` owner. It uses the current breakpoint's bounds and
widget-kind limits, compacts through the existing grid compactor and invokes one
commit callback. Inspection remains available in read-only mode; move and resize
do not. See the local [semantic canvas journey](testing/site-agent-canvases.md).

Every agent or HTTP mutation is a validated closed dashboard delta with a
mutation id and the revision it started from. A conditional revision claim,
child changes, delta record, and version snapshot commit in one transaction.
A person's layout saves from edit mode keep every part of that but the extra
row: inside ten quiet minutes they collapse into one `DashboardVersion`, which
moves up to each new revision instead of being followed by another, so
history reads one version per sitting rather than one per drag. Leaving edit
mode seals it (`POST /api/dashboards/:id/versions`), and so do ten quiet
minutes and a write by anyone else, each read from stored rows so every API
replica agrees (`packages/dashboard/src/services/dashboard-layout-versions.ts`).
Retried mutation ids replay safely; a different stale write returns a visible
revision conflict and makes no partial change. Widget kinds, labels, bindings,
layout, locks, filters, executive insights, source-note visibility, and
presentation styling are all therefore updated in place on one persistent
dashboard rather than producing replacement artifacts.

On project Overview and in Dashboards, the title of every tile is available
immediately. Its detail and compact widget reads start near the viewport or
on keyboard focus. A covered grid keeps the mounted pictures while its
queries are disabled. Live updates still invalidate them. Back and scrolling
bring stale previews up to date as they become visible, including other
dashboards that use the same source.

The dashboard page subscribes to those committed revisions and renders the
current layout while viewing. In edit mode the layout saves at the end of each
drag or resize, sending `If-Match` with the revision it was edited from; a
save the dashboard has moved past is refused, the live layout is reloaded and
the one status line says "Updated by someone else just now". **Done** only
leaves edit mode; there is no unsaved arrangement to keep or discard. **Follow changes** briefly outlines changed
widgets and scrolls the dashboard's content to the first change; it can be turned
off and respects reduced motion. Initial load and replay of an unchanged revision
do not move the reader.

## Internal reporting and recurring work

`dashboard_ticket_data` reads entitled boards and projects within the selected
team. Filters are explicit; the dashboard's project is not an implicit limit.
The designer preserves source provenance and distinguishes current ticket state
from historical delivery dates when explaining a metric.

The conversation's **Triggers** section shows this dashboard's scheduled work,
its instructions and next/last run. Ask in the same conversation to create,
inspect or cancel your updates. Schedules retain their authorizer and destination,
and recheck access when fired. A shared schedule listing cannot expose launch
credentials or grant someone else's authority. Deleting the dashboard deletes
its scheduled work and its channel together. Browser and research access remain
subject to their existing team grants at execution time.
The dashboard's **Edit → Delete dashboard** action confirms that permanent
removal. It is offered only when the API's existing archive/delete authority
allows it; cancelling keeps the dashboard, conversation and schedules intact.

`GET /api/v1/integrations/dashboards/:id` also answers `viewerCanEdit`, the
reader's `edit` decision from `resolveDashboardAccess`. Web, iOS and Android
offer Edit, Rename and hand-added widgets only when it is true, so someone who
may only view a dashboard is not offered a change the server would refuse.

## Layout and design review

Dashboard Designer arranges a dashboard by rows and is told what the result
looks like after every change. Both are agent tools; neither adds a screen.

`dashboard_widget_move` takes `rows`, top to bottom. Each row lists its widgets
left to right and may give a height in grid rows. On the 12-column large grid a
row's widgets share the width equally, the leftmost taking any spare column,
unless the row gives `widths`, the columns each widget takes, adding up to 12
(a trend beside a breakdown is `[8, 4]`). They take one height: the given one, or the tallest default among the row's
kinds, capped at the smallest maximum in the row. The defaults are stat 4,
status 3, gauge 5, timeseries, bar, donut and scatter 8, and table 10. Rows
stack with no gaps. The medium grid puts two widgets on a line at 4 columns
each, and a widget left alone on its line takes all 8 or its kind's maximum.
The small grid gives every widget its own line at 4 columns. Heights carry
over. A grid row is 32 px with a 12 px gap, so `h` rows are `44h - 12` px:
4 rows are 164 px and 8 rows are 340 px.

Rows are refused, in words that name the widget and the correction, when a
widget id is unknown, repeated or left out; when a row would make a widget
narrower or wider than its kind allows (five number cards in one row, a donut
alone in a row); when given widths do not add up to 12; and when a given height
is outside a row widget's limits.
`rects` stays for exact placement and behaves as before; a call sends one or
the other. Either way the result is one `set_layout` operation, so the layout
validator, a person's locks, the revision claim and live publication apply as
they do to a drag.

`dashboard_read` and every successful change (`dashboard_delta_apply`,
`dashboard_widget_add`, `dashboard_widget_update`, `dashboard_widget_move`,
`dashboard_widget_remove`, `dashboard_presentation_update`) end with a design
check of the dashboard as it then is: `Design check: no findings.`, or a count
and one line per finding. In `dashboard_read` the check follows the
untrusted-data frame, and each widget's line gives its large rect and its
height in px. The check reads the large layout and the widget definitions:

| Rule | Fires when |
| --- | --- |
| `unplaced_widget` | a widget has no rect on the large layout |
| `overlap` | two rects overlap |
| `row_not_filled` | consecutive grid rows hold a widget and leave the same columns empty |
| `chart_too_short` | a timeseries, bar, donut or scatter is under 6 rows tall |
| `table_too_short` | a table is under 6 rows tall |
| `stat_too_wide` | a number card is over 6 columns wide |
| `tables_stacked` | three or more tables are each 12 columns wide |
| `sparkline_hidden` | a number card binds a sparkline and is under 4 rows tall, where it is not drawn |
| `caption_hidden` | a widget has a caption and is under 6 rows tall, where it is not shown |
| `title_truncated` | a title is longer than six and a half characters a column, five fewer beside a number card's icon |
| `too_many_series` | a timeseries or bar has more than 8 series |

A finding names the widget by its title, quoted and cut to 60 characters, and
says what to change. It is advice to the agent: no change is refused because of
a finding, and the check never rewrites an arrangement. The Designer's prompt
tells it to fix every finding before presenting. The code is
`layoutDashboardRows` and `reviewDashboardDesign` in `@nessie/dashboard`.

The reproducible browser and backend verification is described in
[the dashboard designer evaluation](testing/dashboard-designer-e2e.md).

HTTP source custody, explicit legacy repair and current identity boundaries follow
[Dashboard source authority](dashboard-source-authority.md).

## Project dashboard discovery

The project Dashboards page and Overview reuse `DashboardPreviewTile`, which
renders the live scaled dashboard and opens its existing detail route.
The project menu's Dashboards disclosure lists that project's dashboards only,
reads them while expanded, preserves its expanded state, and offers retry on
read failure. Creation and deletion invalidate the existing project list query,
so both the preview grid and the menu update together.
