# Team databases: the interface

Part of [the plan](overview.md). Read
[the UI design skill](../../../skills/ui-design/SKILL.md),
[the design system](../../standards/design-system.md) and
[navigation](../../navigation/overview.md) first; this page says what goes on
each screen and the words on it. A clickable mockup of every screen and state
is kept outside the repository; where the two differ, this page wins.

All copy below is en-GB and final unless a review changes it. Every string
ships in the seven admin locales. The words were reviewed once by a reader
briefed as a first-time user; what was adopted and what was not is at the
end.

## Where it lives

Tables are part of Docs, not a rail section of their own (changed on
19 November 2026, when Ondrej asked for a table to be one of the things Docs
holds rather than a separate destination).

- **Home.** The team's list is a page of Docs at `/knowledge-base/tables`,
  reached from a **Tables** row in the Docs browser's first column (and the
  Tree view's top group), right after **My Documents**. Back from it says
  **Back to Docs**.
- **A project's tables.** A project's Docs carries a **Tables** row at the
  top of its first column (Columns view) and of the project's Docs rows in
  the Projects menu (Tree view). It opens `/projects/:projectId/docs/tables`,
  the same list narrowed to that project's tables, pushed over the project's
  Docs. With none, the list says "This project has no tables yet." with
  **Create your first table** and **Import a spreadsheet or CSV**; a table
  made there starts as the project's.
- **Surfaces** (`admin/src/navigation/tables-surfaces.ts`). In Docs (section
  `knowledge`): the list (depth 1); `import`, `deleted` and a table (depth 2,
  identity `table:<id>`); a row (depth 3, the row page a phone uses). In a
  project (section `projects`): the list (depth 2), its import and a table
  (depth 3), a row (depth 4). Back from a table says **Back to Tables** and
  returns to the list it was opened from. Every Tables screen shows its Back
  on a wide layout too, because no rail row leads back to the list.
- **One table, two addresses.** A table opened from a project's list keeps
  the project's address, so its row pages, its import and its Back stay in
  the project (`useTablesPaths`, read from the address). A copied link and a
  conversation card always name the team address
  (`/knowledge-base/tables/:tableId`). Recently deleted is the team's, from
  either list.
- **Doorways.**
  1. In Docs: the **Tables** row, and **New** → **Table** in the toolbar's
     New menu and in a folder's right-click menu. A table is not kept in the
     folder. The dialog starts on a project when it was opened from that
     project's Docs, its Documents folder or a folder opened to that one
     project (`metadata.projectDocuments` or `visibility: 'project'`; every
     space carries a project id, so the id alone says nothing), else on the
     whole team, and the table opens once it is made.
  2. In a conversation: the table card an agent's work posts, with **Open
     table**.
  3. In Documents: a spreadsheet's and a CSV or Excel file's More menu has
     **Make a table from this**, which opens the import at its second step.
  4. For an agent: the `tables` operating guide says a spreadsheet too
     large to read in one call is better imported as a table. (There is no
     such refusal for a person: the 10,000-cell limit is the agent tools'.)
  5. In an agent's tools (Agents › the agent › Advanced › Access): the
     Tables group, switched like any other.
- With `NESSIE_TEAM_DATA=off` the Tables rows, New → Table, the doorways and
  the tools are all absent, and the Tables addresses answer the shared
  not-found page.

## 1. Tables (the list), `/tables`

Title row: the Tables icon, **Tables**, and two actions: **Import** and
**New table** (primary).

### First time: the team has no tables

No error, no empty table, and nothing about how it is stored. A single
centred column:

> **Keep your team's lists in tables**
>
> A table is a list with a column for each fact: customers, venues, stock,
> applicants. You and your agents can filter it, count it and keep it up to
> date, however long it gets.
>
> [ **Import a spreadsheet or CSV** ]   [ **Start an empty table** ]

Below it, three short lines under **What you can do with one**: "Filter and
count in a click, or ask in your own words." · "Agents add what they find and
tick off what they have done." · "Export to Excel whenever you need it."

The same screen is shown whatever the reason there are no tables: no database
yet, or a database whose tables were all deleted (then a **Recently deleted**
link appears under the buttons).

### Returning: the team has tables

The shared `DataTable`, one row per table, each opening its own page:

| Column | Shows |
| --- | --- |
| Name | The table's name, with its description under it in the secondary style |
| Rows | `4,340` |
| Who can use it | **Whole team**, or the project's mark and name |
| Last changed | `Scout · 2 hours ago` (the person's or agent's name, resolved when read) |

A chevron ends each row. Above the list, a search field filters by name
when there are more than eight tables. Below, **Recently deleted** appears
only when the bin holds something. Paging uses `PaginationFooter`.

### Getting ready

After the first **Start an empty table** or the first import is confirmed,
the button shows its pending state and the screen says:

> **Getting Tables ready for your team…**
> This takes a few seconds, once.

It tries again by itself; nobody presses anything. When it finishes the new
table opens.

### It could not be created

> **We couldn't create your table**
> Nothing was lost. This is a problem on our side. Try again in a minute.
>
> [ **Try again** ]

The `failureCode` is not shown to a member. An organisation owner or admin
also sees one line under the button: "Tell whoever runs this Nessie: the
database server refused to create a database (`permission`)", with the code
that applies.

### Help rail

- **What a table is**: "A list with a column for each fact, that you and
  your agents filter, count and keep up to date."
- **Tables and spreadsheets**: "Use a table for a list you filter, count or
  update row by row. Use a spreadsheet for formulas and layout. A
  spreadsheet can be turned into a table, and a table exported to Excel."
- **Who can use a table**: "Everyone in your team, unless it is limited to a
  project. Then whoever can see that project. Anyone who can see a table can
  change it."
- **Working with an agent**: "Ask it in any conversation: 'Go through the
  Venues table and find the ones with no email.' It needs Tables switched on
  in its tools (Agents › the agent › Advanced › Access). Whatever an agent
  deletes is kept for 30 days and can be restored, as when a person deletes
  it."
- **Where it is kept**: "In your team's own database, separate from every
  other team's."

## 2. New table

**New table** opens a dialog (the shared dialog shell):

- **Name** (required), placeholder "Venues".
- **What is one row?** (optional), placeholder "One venue we might sell
  to". It is the table's description and what an agent reads first.
- **Who can see and change it**: **Whole team** (default), with "Everyone in
  your team, and their agents, can see and change it." under it; or **Only
  one project**, with the project picker and "Only people in that project,
  and their agents."
- **Create table**.

The table opens with three starter columns the person can rename or remove:
Name (Text), Notes (Long text), Done (Yes/No), and no rows.

## 3. A table, `/tables/:tableId`

The page a person spends their time on. It fills the viewport; the grid
scrolls, the page does not.

**Title row**: Back, the Tables icon, the table's name (click to rename),
and actions: **Add row** (primary), **Ask a question**, and a More menu:
Import rows · Export · History · Copy link · Table settings · Delete table.

**Below the rule**, in order:

1. The description, one line, when there is one.
2. **Views**, the shared `TabBar`, kept in the address with `useTabParam`:
   **All rows**, then each saved view. A view's menu: Rename, Update with
   what is showing, Delete.
3. **The bar**: **Filter** (with the count of conditions when there are
   any), **Sort**, **Columns**, **Summarise**; then **Save as a view**,
   which appears only while a filter, sort or summary is on; then on the
   right a field, **Search this table**, and the count `312 of 4,340 rows`
   (or `4,340 rows`). Each of the first four opens a popover anchored to its
   button.

**Search this table** shows the rows where any text column contains what was
typed, whatever the capitals, as the person types. It is the way to look up
one row. It combines with the filter.

**Save as a view** asks for a name: "Name this view, for example *To
research*. It keeps this filter for you and your team."

**The grid.** A new component, `TableGrid`, built on
`@tanstack/react-virtual`. It is not the spreadsheet widget: that loads a
whole workbook into the browser, and a table is paged from the server. It
looks like one, though: a white sheet with thin grey gridlines and a light grey
header row and row-number column, white in every theme, dark ones included
([the sheet](../../standards/team-tables.md#the-sheet)).

- Header cell: the type's small icon, the column's name, and a caret. Click
  the name to rename in place. The caret opens the column menu: Sort A to Z ·
  Sort Z to A · Filter by this column · Edit column · Hide · Insert a column
  left · Insert a column right · Remove column. Drag a header to reorder,
  drag its edge to resize.
- The last header is **+**, with the label "Add a column", which opens the
  column dialog.
- A row-number gutter on the left; hovering it shows a checkbox. Selected
  rows raise a bar at the bottom: `3 rows selected` · **Delete 3 rows** ·
  **Export selected** · Clear. Deleting shows a toast, "3 rows deleted.
  **Undo**". Above 50 rows it asks once first: "Delete 4,340 rows? They are
  kept for 30 days and can be restored from History."
- The first data column stays in place while the rest scroll sideways.
- A cell shows its value in its type's form: a tick for Yes, a pill for a
  Choice, a link for a Link or Email, right-aligned figures for numbers,
  the team's date format for dates. An empty cell is empty, never "null".
- **Editing.** Click selects a cell; Enter, F2, typing or a double-click
  edits it; Enter saves and moves down, Tab saves and moves right, Escape
  abandons. Arrow keys move. Each type has its editor: a text field, a
  number field, a checkbox that toggles on Space, a date picker, the
  choices as a list. Copy and paste work for one cell and for a block of
  cells into existing rows. A save is one `update` with the row's version.
- **Saving does not wait for the server.** Enter, Tab or leaving the field
  closes the editor and moves on at once, and a Yes/No box flips the moment
  it is pressed; the grid draws the new value and the save goes out behind
  it. Saves go out one at a time, in the order they were made, so a second
  edit of the same row names the version the first one answered with. The
  rows are read again once, after the last save of a run has settled, and a
  live change heard while saves are still going out waits for that read.
- **A Yes/No cell** is a box in the middle of the cell, across and down:
  ticked for Yes, empty for No and for a cell never set.
- **A value that does not fit** keeps the editor open with one line under
  it: "That isn't a number.", "Choose one of the choices.", "Another row
  already has this value.", "This column can't be empty." One the server
  refuses after the editor has closed goes back to what the row holds and
  opens that cell again with the reason; while the person is typing in
  another cell, the reason is a toast instead.
- **Someone else changed the row first**: the cell takes the new value and
  a toast says "Scout changed this row a moment ago. It now shows the
  latest." The person's own text is offered back in the toast as **Use
  mine**.
- **Live changes.** When another person or an agent writes, the rows on
  screen refresh and changed cells flash once. An agent at work shows in a
  line above the grid: "Scout is updating this table · **See what
  changed**", which opens History.
- **New row.** **Add row**, or the empty line at the bottom of the grid,
  adds a row and puts the cursor in its first cell.
- **Footer.** One line that stays at the bottom. Its first cell reads "Add a
  total" until one is set, then "Of the 312 rows showing:". Under each
  column, the person picks from a menu: None · Filled in · Blank · Different
  values · Total · Average · Lowest · Highest (the last four for numbers;
  Earliest · Latest for dates). It is computed by the server over the rows
  that match the filter and the search.
- Loading: the header at once, eight skeleton rows, then rows. Scrolling
  loads further pages of 200.

**States of the grid**

| State | What shows |
| --- | --- |
| No rows yet | The header, then: "**No rows yet.** Add the first one, or import a spreadsheet." with **Add row** and **Import rows** |
| No rows match | "**No rows match this filter.**" with **Clear the filter** |
| Could not load | "**We couldn't load these rows.**" with **Try again**; the reason under it when it is one a person can act on ("That took too long. Narrow the filter.") |
| The table is full | A line above the grid: "This table has reached 250,000 rows. Delete rows, or start another table, to add more." |
| The table was deleted | "**This table was deleted** by Asha on 12 November. It can be restored until 12 December, then it is deleted for good." with **Restore table** |
| Not found or not yours | The shared not-found page; a project's table says nothing about existing |

### Filter, Sort, Columns, Summarise

Four popovers that each edit one part of the same query. What they set is
what the grid shows and what **Save as a view** keeps.

- **Filter.** A list of conditions, each one row: a column, an operator in
  words for its type, and a value in that type's editor. Above the list:
  "Show rows that match **all** | **any** of these". **Add a condition**.
  **Add a group** nests one level for "any of these" inside "all of these".
  Operators in words: Text: is, is not, contains, starts with, is blank, is
  filled in. Numbers and dates: is, is not, more than, at least, less than,
  at most, between, is blank, is filled in. Dates also: in the last… days,
  this week, this month, last month. Yes/No: is yes, is no, is blank.
  Choice: is, is any of, is not, is blank. Any column: **is in another
  table's column**, **is not in another table's column**, whose value is a
  picker that reads "Email in **Protected accounts**". Text conditions
  ignore capitals unless **Match capitals** is ticked.
- **Sort.** Up to three sorts, each a column and A to Z / Z to A (smallest
  first / largest first for numbers, oldest first / newest first for dates).
- **Columns.** A checklist to show and hide columns, with Show all.
- **Summarise.** "Group rows by" one to three columns (a date column offers
  by day, week, month, year), and "Show for each group": Number of rows by
  default, plus Rows with a value in a column ("Rows with an Email"), and
  Total, Average, Lowest, Highest or Different values of a column. The grid
  then shows one row per group, read-only, with a line above it: "Showing a
  summary. **Show the rows**". Clicking a group's row opens All rows
  filtered to that group. A summary of more than 1,000 groups says "Showing
  the first 1,000 groups."

## 4. Ask a question

**Ask a question** opens a panel above the grid (it pushes the grid down; on
a phone it is a full-height sheet).

> **Ask in your own words**
> [ How many food venues in York have an email? ____________ ] [ **Ask** ]

1. **Ask** shows "Working it out…" in the box. The grid, the Filter count
   and the row count do not change.
2. The panel reads the plan back in one sentence, built from the query by
   code in the person's language: "**This will count the rows** where
   Category is Food, Town is York and Email is filled in." Under it:
   **Run** (primary) and **Change it**.
3. **Run** runs it. A count or a total with no grouping answers in the
   panel, and the line stays until the question changes: "**434 rows** where
   Category is Food, Town is York and Email is filled in." Anything else
   shows in the grid, and the bar's count reads `312 of 4,340 rows` or
   `14 groups`, with **Export these rows** and **Save as a view** beside it.
4. **Change it** opens the builder under the sentence: **Rows where** (the
   filter list), **Summarise by**, **Sort**, **Show columns**, then **Run**.
   It is the same four parts as the bar, laid out in full. A person who
   prefers to build by hand opens it with **Build it by hand**, a quiet link
   beside **Ask**, without asking anything.

The person always sees what will run, in words, and presses **Run**. A
question only reads the table, so nothing is at risk; the read-back is there
because the model's reading of the question can be wrong, and a wrong count
that looks right is worse than one more press.

- When the model answers that it cannot: its reason above the builder
  ("There is no column for opening hours."), and the builder untouched.
- When the model is unavailable: "We couldn't work this out just now. Build
  it by hand instead.", with the builder open.

The panel's ⋯ menu holds **Edit as code (advanced)**: the query document in
a code editor with **Apply**. A document that is not valid lists each
problem under the editor in a sentence, with the allowed values ("There is
no column called “emial”. This table has: Name, Town, Category, Email…"),
and does not apply. Applying fills the builder; a document the builder
cannot draw (a deeper nesting than one group) stays in code and says so.

## 5. Add or edit a column

A dialog from **+**, from the column menu's Edit column, and from Insert:

- **Name** (required).
- **Type**, a list with a one-line gloss each: Text · Long text · Number ·
  Whole number · Yes/No · Date · Date and time · Choice · Email · Link ·
  Phone.
- For Number and Whole number: **Unit** (optional), "£, kg, %". For Number:
  **Decimal places**.
- For Choice: the list of choices, add, rename, reorder, remove.
- **What it holds** (optional), one line; agents read it.
- **Can't be empty** and **No duplicates**, two switches.
- **Add column** / **Save**.

Changing the type of a column with values shows, before saving: "All 4,340
values convert." or "**38 values aren't whole numbers and will be
emptied.**" with a few of them listed, **Show these rows** (closes the
dialog and shows those rows in the grid, the first 100 when there are more),
and the save button becomes **Change and empty 38 values**. Turning on **No
duplicates** when values repeat, or **Can't be empty** when cells are blank,
is refused in place with the count and **Show these rows**.

**Remove column** asks once: "Remove **Opening hours**? Its values are kept
for 30 days and can be restored from History." **Remove column** / Keep.

## 6. Import, `/tables/import`

A flow of four steps a person would say out loud, each a screen with the
next step's button at its end.

1. **Where is the list?** **Upload a file** (CSV or Excel; a drop zone) or
   **Choose from Documents** (the Documents picker, showing spreadsheets and
   CSV and Excel files). An Excel file with several sheets asks **Which
   sheet?**.
2. **Check the columns.** "We read **4,340 rows** and **147 columns** from
   *Venues master.xlsx*." Above the list: a switch "**The first row is the
   headings**", **Include all** / **Include none**, a **Find a column**
   field, and the count "**147 of 147 columns** will be imported." Then
   every column, in a scrolling list, one line each: a switch to include it,
   its name (editable), its type (a menu, with the suggestion chosen), and
   three sample values. A suggested type other than Text carries its reason
   in small type: "Only 6 different values, so you'll pick from a list.",
   "Every value is a whole number, so it can be added up.", "Every value is
   a date, so it can be sorted by date.", "Every value is an email
   address." Then: **Table name**, **Who can see and change it**, and
   **Import 4,340 rows**. Importing into an existing table (from its More
   menu) instead shows each file column matched to a table column, with
   **Don't import** and **New column** as choices.
3. **Importing…** A bar and "1,500 of 4,340 rows". "You can leave this
   page; the import carries on." A team's first import shows "Getting
   Tables ready for your team…" for a moment first.
4. **Done.** "**4,318 rows imported** into Venues." When rows were skipped:
   "**22 rows were skipped** because a value didn't fit its column." with
   **See why** (row number, column, value, reason) and **Download the
   skipped rows**. Then **Open table**.

Failures say what happened and what to do: "This file isn't a CSV or Excel
file.", "This file has 310,000 rows; a table holds up to 250,000. Remove
rows you don't need, or split the file and import each part into its own
table.", "We couldn't read this file. Save it again as .xlsx or .csv and try
once more."

## 7. Export

A small dialog from More › Export and from **Export these rows**: **What**:
the rows showing (with the count) or the whole table. **As**: Excel or CSV.
**Export**. The browser downloads the file; a large export shows "Preparing
your file…" on the button until it is ready.

## 8. History and Recently deleted

- **History** (More › History, and "See what changed") is a drawer on the
  right listing the table's changes, newest first: who, what, when, in a
  sentence that names the row by its first column. "Asha changed Status of
  **The Copper Kettle**: New → Contacted · 13:40" (the name opens that row)
  · "Scout changed Status in **120 rows** · 14:02", with **Show these rows**
  · "Scout deleted 14 rows · 11:15" · "Scout removed the column Fax ·
  yesterday". An entry for deleted rows or a removed column carries
  **Restore** while it can still be restored.
- **Recently deleted**, `/tables/deleted`: deleted tables (name, who, when,
  "can be restored until"), each with **Restore**. Organisation owners and
  admins also see **Delete all for good**, which asks twice: "Delete 1 table
  for good?", then "This can't be undone."

## 9. Table settings

A dialog: **Name**, **What is one row?**, **Who can see and change it**
(Whole team, or Only one project, with the same lines under them as in New
table). Changing a project's table to Whole team is offered only to a person
who may change that project, and says first: "Everyone in *Team* will be
able to see and change this table." Under a fold **For agents**: "Agents
call this table `venues`." **Delete table** is at the foot, and asks:
"Delete **Venues** and its 4,340 rows? It can be restored for 30 days from
Recently deleted."

## 10. The table card in a conversation

`ChatCardShell`, like the Outbox request card: the Tables icon, the table's
name, `4,340 rows · Whole team`, the view's name when the card points at
one, and **Open table**. For a viewer who cannot use a project's table:
"This table is only for the **Public sector** project. Ask someone in it to
add you." (A protected project's name is one of the facts a non-member may
read.) For a table in the viewer's Recently deleted: "This table was
deleted." For any other table the viewer cannot read: "You can't open this
table."

## Phones (390 px)

Designed for what a person does on a phone: look something up, change one
row, check what an agent did. Not a shrunken grid.

- **Tables**: the list as stacked rows (name, then rows · who can use it ·
  last changed). **New table** and **Import** are in the screen bar's menu.
- **A table**: under the title, the **Search this table** field with **Ask
  a question** beside it. Then rows as a list: each shows its first column
  as the title and the next two as a line under it. The bar keeps
  **Filter**, **Sort** and a **⋯** for Columns and Summarise; each opens a
  bottom sheet. Views are a horizontally scrolling tab strip. **Show as a
  table** in the title row's menu shows the real grid, scrolling both ways
  with the first column fixed, for a person who wants it.
- **A row**, `/tables/:tableId/rows/:rowId`: every column as a labelled
  field in its type's editor, one under another. Each field saves when it is
  left and shows "Saved" beside it for a moment; a value that does not fit
  shows its reason in red under the field. **Delete row** is in the screen
  bar's menu.
- **Ask a question**: a full-height sheet, the question box first.
- **Import**: step 2 lists columns as cards (name, type, samples).
- Every target is at least 44 px; dialogs fit or scroll with their buttons
  in reach.

## Words

Use: table, column, row, type, view, filter, summary, total, blank, filled
in, whole team, project. Avoid: database (except the help rail's one line),
query, draft, schema, dataset, record, field, aggregate, null, unique,
provision, key, limit. The `key` agents use is shown only under **For
agents** in a column's dialog and in Table settings.

## The first-time-user review

Adopted: the answer stays in the panel after Run; nothing on the grid
changes before Run; "Ask a question" and "Ask" in place of "query" and
"draft"; the builder behind **Change it**; no storage talk on the first
screen and plainer waiting and failure words; Include all, Include none,
Find a column and a count in the import; reasons that say what a type gives
you; **Save as a view** as a labelled button; one always-visible search
field in place of Find; search and Ask first on the phone; "See what
changed" on the agent line; history that names the row; "Who can see and
change it" with a line under each choice; plainer words for the lookup into
another table, the summaries and the footer; no Limit in the builder; code
editing moved to a menu; **Show these rows** when a type change would empty
values; a counted delete with Undo and one question above 50 rows; "Delete
all for good"; what happens after the 30 days; "Saved" on the phone's row
page; the card that names the project.

Not adopted:

- **Answering in one press, with no read-back.** The person must see what
  will run before it runs. The sentence and **Run** stay; the wording is
  what changed.
- **A "Give this to an agent" button that opens a conversation with the
  table attached.** There is no attachment of a table to a message yet, and
  inventing one here would be a second way to address an agent. The help
  rail says how to ask an agent and where its switch is, and **Copy link**
  gives a person something to paste. A proper hand-off is a later change.
- **"Did you mean Email?" in the code editor.** The refusal lists the
  table's columns, which is the contract everywhere else.
