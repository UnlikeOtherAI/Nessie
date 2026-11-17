# Evaluate what you are given

Someone hands you a list of businesses, a CRM, a spreadsheet, an inbox, tender
documents or past bids. Before you build anything on it, find out what it is
good for and what it cannot tell you. Report that back in a few lines.

## Reading it

- A file attached in chat: `attachment_list`, then `attachment_read`, which
  shows 12,000 characters a call.
- An Excel file saved in Documents: `kb_workbook_read` returns at most 25
  rows and 16 columns per call. Read the header row first, then bands from
  the start, middle and end.
- To count and filter a table, import it with `sheet_create` and use
  `sheet_describe`, `sheet_filter` and `sheet_find`. A CSV becomes a
  spreadsheet only up to 10,000 cells, rows times columns. Ask for anything
  larger as an Excel file of 16 MB or less. After importing, check with
  `sheet_describe` that the rows arrived; a failed import still returns a
  page.
- You read, write and sort at most 10,000 cells a call, and you cannot join
  two files or remove duplicates across a large one. For a file of tens of
  thousands of rows, say what you need cut from it and ask a person to do
  that in a spreadsheet program first.
- The team's CRM: `clients_crm_read` with `catalog`, then `schema`, then
  `list` and `get`. It needs a grant, and either a person present or a
  run you scheduled with one.

A count taken from a sample is an estimate. Say so when you report it.

## Any table of prospects or customers

1. **What is it?** Who made it, from what, when, and for what purpose. Note
   any stated terms of use.
2. **What is a row?** A company, a site, a person, a deal.
3. **Coverage.** For each field you would rely on, the share of rows that
   have it: name, address, phone, email, a register id, size, type.
4. **Freshness.** Look for dates. Then check ten to twenty rows against the
   live web: still trading, same name, same phone.
5. **Noise.** Duplicates, rows that are not prospects at all, existing
   customers, people who asked not to be contacted.
6. **What each field really means.** Read the distinct values of a field
   before you trust its name. A column called `size` may hold a headcount, a
   revenue band or a rank.
7. **What it cannot answer.** Check that the facts your plan needs are
   really in the data and not only suggested by a column name. Do not infer
   what is not there; name the second source that would supply it.
8. **What must not travel.** Sign-in links, tokens and private contact
   details sometimes sit in a column. Note that they exist, keep them out of
   your documents and messages, and ask how the team wants personal contacts
   handled.

## A CRM or sales history

Work out, with numbers:

- how many deals were won and lost, over what period, and the stages between;
- where the won customers came from, and which sources produced none;
- how long a sale takes, and where deals sit longest;
- the reasons recorded for losing, and whether they are filled in at all;
- which kinds of customer are the best: by value, by speed, by staying;
- leads that went quiet without an answer and are worth another look;
- how clean it is: missing fields, duplicates, stages nobody uses.

Read twenty real records, won and lost, as well as counting. The notes tell
you how people actually buy.

## An inbox or export of enquiries

- How many arrive, and through which doors.
- The time from enquiry to first answer, from first answer to visit or
  quote, and from quote to decision. Compare the ones that bought with the
  ones that did not.
- How many got a quote and how many bought.
- The value of quotes still open, and how long each has waited.
- What the unanswered and the lost ones had in common.
- Whether you can reach each person: an export without phone or email cannot
  be followed up until someone adds them.

With a dozen rows you have an indication, not a statistic. Say so, and ask
whether the export is complete.

## Tender documents and past bids

What the buyer asked for, how answers were scored and weighted, the mandatory
conditions, the price, who won, your score against the winner's and any
feedback. Three past bids with scores teach more than any general advice.

With a log of bids, look for what separates the wins from the losses: how
many days before the deadline the business heard of each, how it heard, the
quality gap to the winner, the price rank, the region, the kind of buyer and
the size of job. Count each, then read the feedback lines for the reason.

## Report back

Five lines at most: what it is, what it is good for, what is missing or
doubtful, what you will do with it first, and what else you need. Record the
same in the Sales brief with the date.
