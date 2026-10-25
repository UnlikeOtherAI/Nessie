# Add contacts: by hand, import, and pasted text

The separate Documents spreadsheet importer accepts compressed workbooks up to
16 MiB and declared uncompressed contents up to 256 MiB. A larger original can
remain a file in Documents, with a smaller linked progress workbook when only
source identifiers and research status need editing. Oversized multipart files
are drained without retaining their bytes so the browser receives the size
refusal; the parser must not be destroyed mid-upload.
New pages in older project-owned spaces derive the owning team from the space's
canonical project or agent when the space has no direct team reference. This
keeps spreadsheet imports and their captured inference origin in the same team.

**Clients → Contacts → Add contacts** is the one way people are brought in.
It is the page's header button, and **Add contacts** under the **+** beside
Contacts in the Clients menu, which opens it over whatever screen the person
is on. It adds to the selected team's CRM; a team that has not chosen one is
told where that is done.

The dialog has three ways in, drawn as tabs:

- **By hand** is the CRM's own record form, with one question after it: which
  list the contact joins.
- **Import** reads a file or a connected service.
- **Paste text** reads people out of anything pasted: an email signature, a
  list from a document, meeting notes. It is offered where the server has a
  model to read it.

Import and Paste text end in the same place: the people found, each with a
tick, and the list they go into. Nothing is written before **Add** is pressed.

## Where an import reads from

- **File.** XLSX, XLS, XLSM, XLSB, ODS, CSV, TSV and TXT, up to 8 MiB, 20
  worksheets, 10,000 rows and 100 columns. Delimited text is UTF-8 or UTF-16
  with a byte-order mark; CSV columns use commas or semicolons. Formulas and
  macros are never run; a formula cell needs a saved result that can be
  verified. **Use a spreadsheet saved in Documents** takes one exact saved
  version instead of an upload: a search box and one **Spreadsheet** choice,
  whose line, once one is chosen, says when it was saved and that later edits
  are not included. A version that carries a private conversation's content is
  refused before anything reads it.
- **LinkedIn.** LinkedIn's own export: `Connections.csv`, or the ZIP it
  arrives in, with the three steps to get it. Where the server has a LinkedIn
  app, **Connect LinkedIn** reads the connections directly; LinkedIn allows
  that for members in the EU, the EEA and Switzerland.
- **Mailchimp.** **Connect Mailchimp** opens Mailchimp's sign-in in a window
  of its own; then one audience is chosen. The sign-in is used for that one
  import and is not kept.
- **HubSpot.** The team's own HubSpot connection: every contact, or one list.
  A team owner or admin may read it. A team whose records are HubSpot's
  already is told there is nothing to import.

A source the server cannot offer is not drawn.

## From a source to people

The source is read, its heading row found, its columns matched to the CRM's
fields, and every row checked, with nothing pressed. A given name and a
family name in two columns become one name. Another service is read a page at
a time while the dialog is open, and says how many people it has read so far.

Where the columns cannot be matched unaided, the dialog asks **Say what each
column holds.** in one table, a row per source column: its heading (or
*Column 4* when it has none), the first value in it, and a select of the CRM's
fields by label — the name marked *needed* — then **Leave out** and **A new
detail…**, which asks for the detail's name in the same cell. When the model
could not read the columns the sentence says so and ends in **Try again**, the
only retry. **Change worksheet or header row** is a link above the table when
the file has more than one worksheet or its header row is not the first.
**Back** returns to the file, or to the people when the step was opened from
them; **Continue** waits until a column holds the name, and what is still
missing is said under the table ("Choose the column with the name.", "Email
is chosen for two columns."). Below `sm` each column is a block of its own,
one under another; the table never scrolls sideways. **Change** on the review
opens the same step at any time before adding.

## Checking the people

The review lists everyone found. Each row is a name and the first few values
that will be saved. A row that cannot be added (an email that is not one, a
phone number without a country code, a missing required value) says why and
has no tick to give. Under the intro, one quiet line says how many empty rows
were left out and how many cannot be added, with **Show them**; a second
names the fields the columns fill (the headings left out are its tooltip) and
**Change**. Search narrows the list; **Tick all** and **Untick all** act on
everyone.

Whether somebody is already a contact is known only when they are added: the
CRM is asked for each person just before the write. Someone it already holds
is not added twice, and joins the chosen list all the same.

**Add to list** offers no list, each of the team's lists, and **New list…**,
named there.

## Adding, and after

**Add** saves the choice, prepares any new text property the mapping asked
for, and writes five people per request, as the signed-in person. If the CRM
wants an approval or more information for a new property, or refuses it, the
dialog says which and writes nobody.

Closing the dialog while people are being added pauses it. The import's id
stays in the Contacts address, so reopening **Add contacts** or reloading
shows **Adding is paused** with **Resume import** and **Leave the rest out**;
reading it back never writes. Closing before anything was added erases what
was read. An import started from the menu on another screen carries on on the
Contacts page, whose address keeps it.

When it ends the dialog says how many were added and where they are, how many
were already contacts, and how many are not in. **See which** shows a receipt
a row with its reason, a link to each record that is in, **Replay this row**
for a write whose outcome is uncertain, and **Download issues CSV**.
**Open** the list goes to its page.

Staged contents are encrypted, belong to the person who staged them, and are
erased when the import ends, is cancelled, or after 24 hours. Receipts keep
row numbers, record keys and issue codes, never values.

## Lists

A list is a named group of the team's contacts, seen and changed by everyone
in the team. **New list** is under the Contacts **+**. A list is a row under
Contacts and a view of the Contacts page, renamed by pressing its name in the
page's title and deleted with **Delete list** in its header or on its menu
row. Deleting a list removes nobody from
the contacts. **Add to list** on a contact's row puts an existing record in a
list; **Remove** on a list's page takes it out.

The request contracts are in [client-import-api.md](client-import-api.md),
the rules in [the lists and sources standard](standards/comms-contact-lists.md),
and the browser evaluation in [the test guide](testing/client-import-e2e.md).
