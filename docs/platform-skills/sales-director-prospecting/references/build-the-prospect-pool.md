# Build the prospect pool

The pool is every business or person worth contacting, each with the reason
they qualify and where the information came from. It is a spreadsheet you can
defend row by row, not a number to boast about.

## 1. Define who is in

Write, in the Sales plan, before you collect anything:

- who qualifies, in terms you can check in data (type, size, place, a system
  they use, a need they show);
- who is excluded: existing customers, past refusals, anyone on the team's
  do-not-contact list, types the business cannot serve;
- what one row is: a company, a site, a person;
- what a buyer must have to be able to buy at all: a company id, a kind of
  device, a licence, a minimum size. Check the business's own sign-up or
  order terms for these;
- which fields you need to score a row and which to contact it.

## 2. List the sources, cheapest first

1. **What the team already holds.** The CRM, past enquiries, lost deals,
   event lists, any list they bought. Judge each with
   Evaluate what you are given (`references/evaluate-what-you-are-given.md` in `sales-director-strategy`).
2. **Public records.** Company registers, licensing, planning and procurement
   records. See Public records (`references/public-records.md` in `sales-director-sources`).
3. **Places the trade lists itself.** Maps listings, trade bodies' member
   lists, exhibitor lists, award shortlists, marketplaces, directories.
4. **Competitors' evidence.** Their customer pages and case studies name the
   kind of buyer who buys this.
5. **Search**, for whatever the above cannot reach.

For each source note what it covers, how fresh it is, what it costs and
whether it needs a key or a login. When the best source needs a connection
you do not have, say so and ask for it:
Tools and connections (`references/tools-and-connections.md` in `sales-director-sources`).

When no source you can reach lists the buyers of an area, do not pretend
that a few search results are a pool. Say which connection would give the
complete list, such as a places service or a register export, start from
what the owners already know, and build the rest when the connection exists.

When a bulk file arrives, write down what it cannot answer before you plan
around it: whether it has contacts, whether the address is where the
business trades, whether a row means the business is open, whether it can
tell one kind of buyer from another. A register is usually good for
counting and for dated signals, and poor for contacting.

## 3. Prove a source on twenty rows

Before scaling, take twenty rows from the source and check them by hand
against the live web. If a quarter are wrong, closed or not the right kind,
fix the definition or drop the source. A pool of fewer than twenty rows is
checked in full. When you can verify only a few rows, hand over those as a
seed, labelled as one, with how many you checked and what would give the
rest. Do not pad it.

## 4. Build it as a spreadsheet

Create it in the Sales folder with `sheet_create`. Keep the pool you work
on to the rows you will really contact: a spreadsheet takes 10,000 cells a
read or write, and a whole register does not belong in it. Hand a copy to a
person with `sheet_export` when they need the file. Columns, in groups:

- **Identity**: name, register id if there is one, address, website.
- **Contact**: the role you want, name if public, phone, email.
- **Fit**: the fields in your definition.
- **Signal**: what changed, the date, the link.
- **Score** and the short reason for it.
- **Source** and **date read**, for every row.
- **Status**: new, contacted, replied, customer, do not contact.

Remove duplicates, existing customers and do-not-contact entries before
anything else. Match on a register id where you have one; names alone
collide.

Records often give an organisation and no person. The organisation, the role
you want and its general number are enough for a first approach by phone or
in person, which a person makes from your call sheet. Add the name when
someone learns it.

## 5. Fill the gaps in batches

- Use `delegate` for look-ups on the web: about five prospects per call,
  with the exact fields you want back and what counts as "not found". Keep
  the task short and ask for a compact table.
- Fill twenty to thirty rows in one run. Write the results, note the last
  row done in the pool, and continue in the next run. Each search is paid.
- Open registers with a free interface answer `http_fetch` directly.
- A task set (`task_set_create`) processes a file row by row and keeps a
  journal. The file must be in Documents, put there by a person. Each row is
  one model call, run one after another, so price the batch first. Its
  processor can search the web only when it runs on a local model with
  search. Use it for steps that need no web look-up.
- Write results back with `sheet_write_range`. An empty cell is better than a
  guess.

## 6. Score with few fields

Pick the three to five fields that the evidence says predict buying: what the
best existing customers have in common, what research said triggers a change.
Show the scoring rule in the plan. Rank, then read the top twenty yourself.
If they do not look like good prospects to you, the rule is wrong.

## 7. Signals are the reasons to make contact

A signal is something that changed for this prospect, with a date and a
source: opened recently, changed owner, hiring for a role, applied for
planning, won a contract, a run of reviews about one problem, a neighbour
closing, a contract coming to its end.

Work out which signals your data can really show. If a signal needs two
snapshots of a list, or a second source, say that and get it. Never record a
signal you cannot show the evidence for.

## 8. Report and hand over

Tell the owners how many rows qualify, how they split by score, what is
missing, and which batch you propose to contact first. The Outbox needs no
import: prepared messages may go to any address. A batch proposed with
`clients_batch_propose` can go to a contact list, to client records or to
addresses you give it. A newsletter needs a contact list, which a person
adds at **Clients → Contacts → Add contacts → Import**, choosing **Use a
spreadsheet saved in Documents** and your pool spreadsheet, up to 10,000
rows. You have no tool that imports. With
`clients_crm_record_write` and a person present you can add a record, one
per call, which suits a few rows and never the pool.

## 9. Keep it alive

Date every row. Set a recurring `schedule_task` to re-read the sources that
change and to mark what is new. A pool nobody has refreshed in six months is
a history file.
