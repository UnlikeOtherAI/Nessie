# A tool declares where it belongs; no surface guesses

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

- **A tool declares where it belongs; no surface guesses.**
  `BuiltinToolDefinition.category` is **required** and its vocabulary is
  `TOOL_CATEGORIES` in `@nessie/schemas` — one ordered list of
  `{id, label, description}` that every surface listing tools renders in order.
  The admin used to infer a category from the tool's id prefix (`file_`,
  `web_`, `kb_`…) and sweep everything unmatched into one "Agent & team"
  bucket; that bucket had grown to hold **75 of 116** builtins, because a new
  tool joined it by default and the only way out was to invent another prefix
  rule. Making the field required means adding a tool without choosing a home
  does not compile, and `packages/runtime/test/builtin-tool-categories.test.ts`
  additionally refuses any category holding more than a quarter of the
  catalogue — crossing that means the category has stopped describing anything
  and needs splitting, not that the ceiling needs raising. A category is a
  place a person would go looking ("where do I turn off email?"), never an
  implementation detail. The category is resolved onto `ToolDescriptor` from
  the definitions at the API boundary, beside `requiresExplicitGrant` and for
  the same reason — it is a property of the tool's code, so re-categorising one
  must never need a migration. The picker renders **every section closed**: 116
  tools across sixteen categories is an index, not a page of switches, and
  searching expands only the sections that still match without disturbing the
  ones a person opened. One component draws that list in both modes
  (`ToolPicker`, `readOnly` for a viewer who cannot change a tool); the
  separate read-only renderer that used to exist had drifted to its own
  grouping, its own cards and no search at all.
- **`calendarRead` is a declaration beside the category, not a category.**
  A builtin that only reads a calendar — the person's own or the team's week,
  never another address — declares `calendarRead: true` and stays in
  `email-calendar`. A supervised member's agents keep exactly these while the
  rest of the category is withheld
  ([member agent rules](member-agent-rules.md#calendar-reading)); a new
  calendar read declares it, or it is withheld.
- **`coding-sessions` holds the protected coding-session permissions.**
  The agent’s Advanced → Access picker separates these from computer pairing
  and local programs in `executors`. Read, execute and named-operation grants
  remain independent, and the group stays in `EFFECTFUL_TOOL_CATEGORY_IDS`.
  Categorisation grants no source authority or runtime availability.
- **`clients` and `social` are Clients' two categories.** `clients_list`,
  `clients_read`, `clients_reply` and `clients_handover` answer customers'
  private messages; `social_comments_list`, `social_comment_reply` and
  `social_comment_hide` answer public comments on a Page's and an Instagram
  account's posts (there is no delete). Both are in
  `EFFECTFUL_TOOL_CATEGORY_IDS`, every tool is `sharedAgentOnly`, and a run
  holds them only with reach — a customer's or a comment's wake of that
  channel, or a person who may handle it
  ([clients-meta-channels.md](clients-meta-channels.md)).
- **`newsletter` is Clients › Newsletter's, and not a corner of `clients`.**
  Its nine tools prepare a campaign and read what came of it; none sends
  ([newsletter.md](newsletter.md#agents)). A customer's wake holds every
  `clients` tool, so a tool that reaches a team's campaigns or the people they
  went to cannot be one: a stranger's message would reach it. The category is
  in `EFFECTFUL_TOOL_CATEGORY_IDS`, because a draft is something the team acts
  on, and a run holds the tools only with somebody to act for — a person, or
  a follow-up wake's reads of its own campaign.
- **`kb_page_presence` is `knowledge`, and serves spreadsheets too.** Who is in
  a page is asked where a person would look for it — beside `kb_page_read` —
  and one tool answers for a document or a spreadsheet by `pageId`; there is
  no `sheet_*` twin. The `knowledge` operating guide names it before an edit
  ([collaboration presence](collaboration-presence.md#agents)).
- **`spreadsheets` is its own category, not a corner of `knowledge`.**
  The twelve `sheet_*` builtins (`sheet_describe`, `sheet_read_range`,
  `sheet_find`, `sheet_replace`, `sheet_write_range`, `sheet_format_range`,
  `sheet_structure`, `sheet_filter`, `sheet_tabs`, `sheet_create`,
  `sheet_export`, `sheet_versions`) declare `category: 'spreadsheets'`.
  Their `nessie_sheet_*` MCP mirrors declare nothing: an MCP tool definition
  (`McpToolDefinition`, `api/src/mcp/tool-context.ts`) carries no category at
  all, because the MCP surface is gated by scopes, not by the tool picker. `knowledge` already held 13 ids, and
  adding twelve more would have put it over the quarter-of-the-catalogue cap
  the test enforces — but the cap is the symptom, not the reason. A person
  choosing tools asks "can it work in spreadsheets?" as one question, and the
  answer should be one switchable group rather than twelve entries scattered
  through the documents list. The category is deliberately **not** in
  `EFFECTFUL_TOOL_CATEGORY_IDS`: a spreadsheet is the organisation's own
  document, a duplicate edit is visible to the agent on its next read and
  reversible through `sheet_versions restore`, and these are high-frequency
  writes where a ledger row per call would be paid where it buys least.
- **A managed connector's groups are its tools' own, carried on the wire.**
  DeepCRM puts `_meta["live.deepcrm/group"]` (`{ id, label, order }`) and
  `_meta["live.deepcrm/access"]` on every tool in its `tools/list`; the
  projection stores what the wire said (`metadata.deepCrm`) and infers nothing
  from a name — a tool that names no group is *Other*, one that names no access
  class is `explicit`. The picker draws a DeepCRM section per team between the
  builtin categories and Connected apps, and DeepCRM's groups inside it as
  **level-2** sections (`DesignerToolGroup.subgroups`, `ToolGroupSection
  level={2}`: the same header one step in, with a switch that reads `true`,
  `false` or `mixed`), ordered by DeepCRM's `order` and labelled by its
  `label`. No group name or order is written in Nessie, and still never a
  prefix. The rule in full is [DeepCRM](deepcrm.md).
- **A person's provider files sit with Nessie's own.** Google Drive, Docs and
  Slides tools and Microsoft's OneDrive and SharePoint reads are `files`;
  Google Sheets and Excel tools are `spreadsheets`. One place to look for
  "files" or "spreadsheets", whichever account holds them; their writes are
  approval-gated, which puts them in the effect ledger whatever the category
  ([Google Workspace](google-workspace.md#drive-docs-sheets-and-slides),
  [Microsoft 365](microsoft-365.md)).
- Finance does not introduce a second category allow-list. Existing tool grants
  apply; see [financial guidance](financial-guidance.md).
