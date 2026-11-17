# Team databases: the interface

Part of [the plan](overview.md). Read
[the UI design skill](../../../skills/ui-design/SKILL.md),
[the design system](../../standards/design-system.md) and
[navigation](../../navigation/overview.md) first; this page says what goes on
each screen and the words on it. The clickable mockup of every screen and
state is kept outside the repository (see the report that accompanies this
plan); builders work from this page and that mockup together.

All copy below is en-GB and final unless a review changes it. Every string
ships in the seven admin locales.

## Where it lives

- **Home.** A rail section **Tables**, between Knowledge and Admin, at
  `/tables`. Section id `tables`, in `NAV_ITEMS`, the phone tab bar's More
  list and the native tab sync like every section. Icon: a grid of three
  columns and three rows with a header band.
- **Surfaces** (`admin/src/navigation/tables-surfaces.ts`): `/tables` root
  (depth 0); `/tables/import` and `/tables/deleted` details (depth 1);
  `/tables/:tableId` detail (depth 1, `fillsViewport`, identity
  `table:<id>`); `/tables/:tableId/rows/:rowId` (depth 2, the row page a
  phone uses). Back from a table says **Back to Tables**.
- **Doorways.**
  1. In a conversation: the table card an agent's work posts, with **Open
     table**.
  2. In Documents: a spreadsheet's and a CSV or Excel file's More menu has
     **Make a table from this**, which opens the import at its second step.
  3. In a spreadsheet import's refusal: the 10,000-cell message ends with
     **Import it as a table instead**.
  4. In an agent's Tools picker: the Tables group, switched like any other.
- With `NESSIE_TEAM_DATA=off` the section, the doorways and the tools are
  all absent.

## 1. Tables (the list), `/tables`

Title row: the Tables icon, **Tables**, and two actions: **Import** and
**New table** (primary).

### First time: the team has no tables

No error, no empty table. A single centred column:

> **Keep your team's lists in tables**
>
> A table is a list with a column for each fact: customers, venues, stock,
> applicants. You and your agents can filter it, count it and keep it up to
> date, however long it gets.
>
> [ **Import a spreadsheet or CSV** ]   [ **Start an empty table** ]
>
> Tables are stored in your team's own database, separate from every other
> team's. It is created when you make your first table.

Below it, three short lines under **What you can do with one**: "Filter and
count in a click, or ask in your own words." · "Agents add what they find and
tick off what they have done." · "Export to Excel whenever you need it."

The same screen is shown whatever the reason there are no tables: no database
yet, or a database whose tables were all deleted (then the last sentence is
dropped and a **Recently deleted** link appears under the buttons).

### Returning: the team has tables

The shared `DataTable`, one row per table, each opening its own page:

| Column | Shows |
| --- | --- |
| Name | The table's name, with its description under it in the secondary style |
| Rows | `4,340` |
| Who can see it | **Whole team**, or the project's mark and name |
| Last changed | `Scout · 2 hours ago` (the person's or agent's name, resolved when read) |

A chevron ends each row. Above the list, a search field filters by name
when there are more than eight tables. Below, **Recently deleted** appears
only when the bin holds something. Paging uses `PaginationFooter`.

### Creating

After the first **Start an empty table** or the first import is confirmed,
the button shows its pending state and the screen says, under the heading:

> **Setting up your team's database…**
> This takes a few seconds and happens once.

It tries again by itself; nobody presses anything. When it finishes the new
table opens.

### It could not be created

> **We couldn't set up your team's database**
> Nothing was lost. This is a problem on our side, not something you did.
>
> [ **Try again** ]

The `failureCode` is not shown to a member. An organisation owner or admin
also sees one line under the button: "Tell whoever runs this Nessie: the
database server refused to create a database (`permission`)", with the code
that applies.

### Help rail

**What a table is** · **Tables and spreadsheets**: "Use a table for a list
you filter, count or update row by row. Use a spreadsheet for formulas and
layout. A spreadsheet can be turned into a table, and a table exported to
Excel." · **Who can see a table**: "Everyone in your team, unless it is
limited to a project. Then whoever can see that project." · **Agents**: "An
agent with Tables switched on can read and change your team's tables.
Deleted rows, columns and tables are kept for 30 days."

## 2. New table

**New table** opens a dialog (the shared dialog shell):

- **Name** (required), placeholder "Venues".
- **What is one row?** (optional), placeholder "One venue we might sell
  to". It is the table's description and what an agent reads first.
- **Who can see it**: **Whole team** (default) or **Only one project**, with
  the project picker.
- **Create table**.

The table opens with three starter columns the person can rename or remove:
Name (Text), Notes (Long text), Done (Yes/No), and no rows.

## 3. A table, `/tables/:tableId`

The page a person spends their time on. It fills the viewport; the grid
scrolls, the page does not.

**Title row**: Back, the Tables icon, the table's name (click to rename),
and actions: **Add row** (primary), **Ask or build a query**, and a More
menu: Import rows · Export · History · Table settings · Delete table.

**Below the rule**, in order:

1. The description, one line, when there is one.
2. **Views**, the shared `TabBar`, kept in the address with `useTabParam`:
   **All rows**, then each saved view, then **+** ("Save this as a view",
   enabled when a filter, sort or summary is on). A view's menu: Rename,
   Update with what is showing, Delete.
3. **The bar**: **Filter** (with the count of conditions when there are
   any), **Sort**, **Columns**, **Summarise**, then on the right the count
   `312 of 4,340 rows` (or `4,340 rows`), and **Find**. Each of the first
   four opens a popover anchored to its button.

**The grid.** A new component, `TableGrid`, built on
`@tanstack/react-virtual`. It is not the spreadsheet widget: that loads a
whole workbook into the browser, and a table is paged from the server.

- Header cell: the type's small icon, the column's name, and a caret. Click
  the name to rename in place. The caret opens the column menu: Sort A to Z ·
  Sort Z to A · Filter by this column · Edit column · Hide · Insert a column
  left · Insert a column right · Remove column. Drag a header to reorder,
  drag its edge to resize.
- The last header is **+**, which opens the column dialog.
- A row-number gutter on the left; hovering it shows a checkbox. Selected
  rows raise a bar at the bottom: `3 rows selected` · **Delete** · **Export
  selected** · Clear.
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
- **A value that does not fit** keeps the editor open with one line under
  it: "That isn't a number.", "Choose one of the choices.", "Another row
  already has this value.", "This column can't be empty."
- **Someone else changed the row first**: the cell takes the new value and
  a toast says "Scout changed this row a moment ago. It now shows the
  latest." The person's own text is offered back in the toast as **Use
  mine**.
- **Live changes.** When another person or an agent writes, the rows on
  screen refresh and changed cells flash once. An agent at work shows in the
  bar: `Scout is updating this table`.
- **New row.** **Add row**, or the empty line at the bottom of the grid,
  adds a row and puts the cursor in its first cell.
- **Footer.** One line that stays at the bottom: under each column, a
  summary the person picks from a menu (None · Filled · Empty · Unique ·
  Sum · Average · Least · Most; the last four for numbers and dates). It is
  computed over the rows that match the filter, by the server. Unset by
  default, so the footer is one quiet line until used.
- Loading: the header at once, eight skeleton rows, then rows. Scrolling
  loads further pages of 200.

**States of the grid**

| State | What shows |
| --- | --- |
| No rows yet | The header, then: "**No rows yet.** Add the first one, or import a spreadsheet." with **Add row** and **Import rows** |
| No rows match | "**No rows match this filter.**" with **Clear the filter** |
| The query failed | "**We couldn't load these rows.**" with **Try again**; the reason under it when it is one a person can act on ("That took too long. Narrow the filter.") |
| The table is full | A line above the grid: "This table has reached 250,000 rows. Delete rows or export and start another table to add more." |
| The table was deleted | "**This table was deleted** by Asha on 12 November. It is kept until 12 December." with **Restore table** |
| Not found or not yours | The shared not-found page; a project's table says nothing about existing |

### Filter, Sort, Columns, Summarise

Four popovers that each edit one part of the same query. What they set is
what the grid shows and what **+** saves as a view.

- **Filter.** A list of conditions, each one row: a column, an operator in
  words for its type, and a value in that type's editor. Above the list:
  "Show rows that match **all** | **any** of these". **Add a condition**.
  **Add a group** nests one level for "any of these" inside "all of these".
  Operators in words: Text: is, is not, contains, starts with, is empty, is
  not empty. Numbers and dates: is, is not, more than, at least, less than,
  at most, between, is empty, is not empty. Dates also: in the last… days,
  this week, this month, last month. Yes/No: is yes, is no, is empty.
  Choice: is, is any of, is not, is empty. Any column: **is in another
  table**, **is not in another table**, with a table and a column picker.
  Text conditions ignore capitals unless **Match capitals** is ticked.
- **Sort.** Up to three sorts, each a column and A to Z / Z to A (smallest
  first / largest first for numbers, oldest first / newest first for dates).
- **Columns.** A checklist to show and hide columns, with Show all.
- **Summarise.** "Group rows by" one to three columns (a date column offers
  by day, week, month, year), and "Show for each group": Count of rows by
  default, plus Sum, Average, Least, Most, Unique of a column. The grid then
  shows one row per group, read-only, with a line above it: "Showing a
  summary. **Show the rows**". Clicking a group's row opens All rows
  filtered to that group.

## 4. Ask or build a query

**Ask or build a query** opens a panel above the grid (it pushes the grid
down; on a phone it is a full-height sheet). It holds the same four parts as
the bar, laid out in full, and two things the bar does not have.

**At the top, the plain-language box:**

> **Ask in your own words**
> [ How many food venues in York have an email? ____________ ] [ **Draft the query** ]

- Pressing **Draft the query** shows "Working out the query…" in the box.
- The builder below fills in, and a sentence above it reads the query back:
  "**This will count rows** where Category is Food and Town is York and
  Email is not empty." The sentence is built from the query by code, in the
  person's language. Nothing has run.
- **Run** runs it. The result replaces the grid's rows; the panel stays
  open so the person can adjust and run again.
- When the model answers that it cannot: the reason, in the model's words,
  above the builder ("There is no column for opening hours."), and the
  builder untouched.
- When the model is unavailable: "We couldn't draft this just now. Build it
  below instead."

**The builder:** **Rows where** (the filter list), **Summarise by**, **Sort**,
**Show columns**, **Limit** (default 200 rows shown at a time; a summary's
default is 200 groups). Then: **Run** (primary), **Save as a view**, and a
quiet **Edit as text**.

**Edit as text** swaps the builder for the query document in a code editor
with **Apply**. A document that is not valid lists each problem under the
editor, with the place and the allowed values, and does not apply. Applying
fills the builder; a document the builder cannot draw (a deeper nesting than
one group) stays in text and says so.

**After Run**: "`312 of 4,340 rows`" or "`14 groups`" in the bar, and
**Export these rows** beside it.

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
values convert." or "**38 values aren't numbers and will be emptied.**"
with **See them** (a list of up to 20) and the button becomes **Change and
empty 38 values**. Turning on **No duplicates** when values repeat, or
**Can't be empty** when cells are empty, is refused in place with the count
and **Show these rows**, which closes the dialog and filters the grid.

**Remove column** asks once: "Remove **Opening hours**? Its values are kept
for 30 days and can be restored from Recently deleted." **Remove column** /
Keep.

## 6. Import, `/tables/import`

A flow of four steps a person would say out loud, each a screen with the
next step's button at its end.

1. **Where is the list?** **Upload a file** (CSV or Excel; a drop zone) or
   **Choose from Documents** (the Documents picker, showing spreadsheets and
   CSV and Excel files). An Excel file with several sheets asks **Which
   sheet?**.
2. **Check the columns.** "We read **4,340 rows** and **147 columns** from
   *Venues master.xlsx*." A list, one line per column: a switch to include
   it, its name (editable), its type (a menu, with the suggestion chosen),
   and three sample values. Above: a switch "**The first row is the
   headings**". Columns whose suggested type is not Text carry the reason in
   small type: "Every value is a number." Then: **Table name**, **Who can
   see it**, and **Import 4,340 rows**. Importing into an existing table
   (from its More menu) instead shows each file column matched to a table
   column, with **Don't import** and **New column** as choices.
3. **Importing…** A bar and "1,500 of 4,340 rows". "You can leave this
   page; the import carries on." The first import of a team shows "Setting
   up your team's database…" for a moment first.
4. **Done.** "**4,318 rows imported** into Venues." When rows were skipped:
   "**22 rows were skipped** because a value didn't fit its column." with
   **See why** (row number, column, value, reason) and **Download the
   skipped rows**. Then **Open table**.

Failures say what happened and what to do: "This file isn't a CSV or Excel
file.", "This file has 310,000 rows; a table holds 250,000. Split the file
and import the parts into the same table.", "We couldn't read this file.
Save it again as .xlsx or .csv and try once more."

## 7. Export

A small dialog from More › Export and from **Export these rows**: **What**:
the rows showing (with the count) or the whole table. **As**: Excel or CSV.
**Export**. The browser downloads the file; a large export shows "Preparing
your file…" on the button until it is ready.

## 8. History and Recently deleted

- **History** (More › History) is a drawer on the right listing the table's
  changes, newest first: who, when, what, in a sentence. "Scout added 120
  rows · 14:02" · "Asha changed Status in 1 row: New → Contacted · 13:40" ·
  "Scout removed the column Fax · yesterday". An entry for deleted rows or a
  removed column carries **Restore** while it can still be restored.
- **Recently deleted**, `/tables/deleted`: deleted tables (name, who, when,
  "kept until"), each with **Restore**. Organisation owners and admins also
  see **Empty now**, which asks twice.

## 9. Table settings

A dialog: **Name**, **What is one row?**, **Who can see it** (Whole team, or
Only one project). Changing a project's table to Whole team is offered only
to a person who may change that project, and says first: "Everyone in
*Team* will be able to see and change this table." **Delete table** is at
the foot, and asks: "Delete **Venues** and its 4,340 rows? It is kept for 30
days and can be restored from Recently deleted."

## 10. The table card in a conversation

`ChatCardShell`, like the Outbox request card: the Tables icon, the table's
name, `4,340 rows · Whole team`, the view's name when the card points at
one, and **Open table**. For a viewer who cannot see the table: "This table
is limited to a project you are not in."

## Phones (390 px)

Designed for what a person does on a phone: look something up, change one
row, check what an agent did. Not a shrunken grid.

- **Tables**: the list as stacked rows (name, then rows · who can see it ·
  last changed). **New table** and **Import** are in the screen bar's menu.
- **A table**: rows as a list. Each row shows its first column as the title
  and the next two as a line under it. The bar keeps **Filter**, **Sort**
  and a **⋯** for Columns, Summarise and Find; each opens a bottom sheet.
  Views are a horizontally scrolling tab strip. A **table / list** toggle
  in the ⋯ menu shows the real grid, scrolling both ways with the first
  column fixed, for a person who wants it.
- **A row**, `/tables/:tableId/rows/:rowId`: every column as a labelled
  field in its type's editor, one under another, saved as each is left.
  **Delete row** is in the screen bar's menu.
- **Ask or build a query**: a full-height sheet, the plain-language box
  first.
- **Import**: step 2 lists columns as cards (name, type, samples).
- Every target is at least 44 px; dialogs fit or scroll with their buttons
  in reach.

## Words

Use: table, column, row, type, view, filter, summary, whole team, project.
Avoid: schema, query language, dataset, record, field, aggregate, null,
provision, key. "Query" appears once, on the button and panel that builds
one, because that is the word a person who wants one will look for. The
column `key` agents use is shown only in a column's dialog, under a fold
**For agents**, with the table's key in Table settings.
