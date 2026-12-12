# Add contacts: by hand, import, pasted text, and lists

Status: **built** (2026-10-14). This is the design pass that preceded the
build, kept for its reasoning about each element. What shipped is described
in [client-import.md](../client-import.md) and
[the lists and sources standard](../standards/comms-contact-lists.md); where
the two differ, those are right. The differences:

- **A list is the team's**, seen and changed by everyone in it, not one
  person's. Newsletter addresses campaigns to lists, which a private list
  could not serve.
- **"Already a contact" is not shown per row.** The CRM can only be asked
  about one person at a time, so it is asked when each person is added:
  someone it already holds is not added twice and joins the chosen list. The
  review instead shows rows that cannot be added, with their reason.
- **LinkedIn does offer an API**, for members in the EU, the EEA and
  Switzerland, to an app LinkedIn has approved. The export file remains the
  way in for everyone; the sign-in is offered where the server has that app.
- **Mailchimp is a sign-in used for one import**, not a kept connection.
- **Putting an existing contact into a list** is built: *Add to list* on a
  contact's row, and *Remove* on a list's page.
- **The mock fixture is gone.** The browser walk drives the real page and
  dialog over a mocked HTTP boundary
  ([test guide](../testing/client-import-e2e.md)).

## What a person can do

- **Add contacts** is one dialog with three ways in, chosen with the one
  segmented strip: **By hand** (the CRM's own record form), **Import** (a
  file, their LinkedIn connections export, a Mailchimp audience, or HubSpot
  contacts) and **Paste text** (any text with people in it; Nessie reads the
  people out).
- Import and Paste text go on to one **review** step: every person found,
  with a tick each, then **which list** they join, then one button that adds
  the ticked ones. One person or five thousand, the same screen.
- A **list** is the person's own named set of contacts for one purpose. The
  sidebar's Contacts **+** opens a short menu, *Add contacts* / *New list*;
  lists sit under Records in the sidebar, each with its count and a "⋯" for
  Rename and Delete; a list page is the Contacts table narrowed to its
  members, and *Add contacts* from there preselects that list.

## Every element, and why it is there

Dialog, every step: the *Add contacts* title. On the first step only, one
line under it, "People who message you are added by themselves. Add the
rest here.", because a first-time person needs to know they do not have to
add everyone. The strip *By hand / Import / Paste text* is the question the
person is answering; once answered it is gone. Buttons sit in a fixed
footer on every step, so on a phone they are never below the fold.

By hand: the CRM's own form (`CrmRecordForm`), with one row added before
the buttons, *Add to list*, because a person building a list adds one
person at a time too. The form's buttons move to the dialog footer
(`formId`), nothing else changes.

Import:

- The source strip *File / LinkedIn / Mailchimp / HubSpot*: short names,
  one choice. Each source's panel has a heading saying what it brings.
- File: "One row per person, with a header row naming the columns. Up to
  10,000 rows." and the file box with the formats it takes. On a phone the
  box is one button, *Choose a file*: there is nothing to drop from. A file
  that cannot be read says so under the file ("Could not read
  connections.csv. Open it in Excel and save it again as CSV or XLSX.") and
  Continue waits for another file.
- LinkedIn: "Get the file from LinkedIn:" and the three steps, the first a
  link to LinkedIn's download page, because the person has to do them; one
  line that most rows come without an email, because the review would
  otherwise surprise them; then the same file box.
- Mailchimp, first time: one sentence, *Connect Mailchimp*, and "Nessie
  only reads your audiences. Nothing changes in Mailchimp." Connected: who
  it is connected as and the one choice, *Audience*.
- HubSpot: connected, the one choice, *Which contacts*; not connected, a
  doorway to Settings; the team's records already in HubSpot, "Your HubSpot
  contacts are already in Nessie, under Records. There is nothing to
  import." with *Open Records* and no Continue.

Paste text: one box, "Text with people in it", a placeholder with three
examples, and one line under it saying what happens and that nothing is
added before they look. *Find contacts* is the only button.

Reading: the heading names what is being read; a bar moves. *Back*.

Review:

- Heading "48 people found in connections.csv": the count and the source
  are what the person checks first. "Untick anyone you do not want. Nothing
  is sent to anyone." — the two worries a first-time person has.
- "3 rows had no name, email or phone and were left out." Only when it
  happened; it explains a count that does not match the file.
- "5 are already contacts and will not be added again. Show only them" —
  only when it happened. Nobody is added twice; with a list chosen the line
  becomes "…: tick them to put them in the list too." and their rows read
  *Already a contact · list only*. Without a list their rows are disabled.
- "Columns used: Name from “First Name” + “Last Name”, … Wrong? Change
  columns", only for a file: the one place a misread column is caught
  before five thousand rows go in; *Change columns* opens the importer's
  existing mapping step.
- A search box from eight people up; the tick count with *Tick all* and
  *Untick all* beside it.
- One row per person: the name, then company, email and phone.
- Footer, always on screen: *Add to list* (No list, each list, *New list…*,
  which asks for the name right there and refuses a name already used) and
  *Back* / *Add 43 contacts*, or *Add 48 to Spring newsletter* when a list
  is chosen. The button says exactly what will happen.

Adding: the count, a bar, "10 of 43 done", and "The ones already added
stay. Closing this pauses adding; open Add contacts again to finish."
*Stop adding*.

Done: "43 contacts added", where they are, and only when it happened, "3
could not be added. See which" (the importer's existing receipts). *Open
Spring newsletter* when a list was chosen, *Done*.

Sidebar: the Contacts **+** menu holds exactly the two things a person
makes here. Lists are rows under a *Lists* heading, each a door onto its
members; rename and delete live in the row's "⋯".

New list: the name and "A named group of contacts, like a mailing or a
call sheet. A contact can be in several lists. Only you see it." A name
already used is refused in place. Creating opens the list, whose empty
state carries the next step, *Add people to Trade fair 2026*, and the
header's duplicate button is not drawn while the empty state says it.

## The naive-user review (2026-10-13)

An Opus reviewer briefed as a first-time small-business user went through
every desktop picture and the main phone ones. Adopted: existing contacts
explained and tickable into a list, the subtitle cut to the first step and
de-jargoned, footer buttons on every step (phone), the phone file button,
the list page's single *Add people to …*, the columns line reworded, the
adding/stop wording, the file error under the file with Continue held, the
HubSpot texts and *Open Records*, the list name placeholder and duplicate
refusal, the Mailchimp read-only line, *Tick all* and *Untick all* both,
the LinkedIn link and email caveat, no filler under Reading, focus off the
close cross.

Not adopted, and why:

- "Lifecycle stage", "No value", "More fields (3)", uppercase labels and
  the pale "Add another" are the CRM form's own (`CrmRecordForm`,
  `CrmFieldControl`), shared by every record; a change there is its own
  task.
- A reason on "3 could not be added": the reason is per row and lives on
  the receipts *See which* opens.
- A "0" count on an empty list: the sidebar draws counts only above zero,
  everywhere.
- "Not linked", Channels and Open on the Contacts table: the existing
  page, not this change.
- The sidebar on a phone: in the app the Clients menu is the Clients tab's
  own page there; the fixture simply hides it.
