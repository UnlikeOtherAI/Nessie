# Systems by trade

Use this page to guess where a business keeps its records, then confirm with
the person. Every business differs; the row tells you what to ask about, not
what is true.

| Trade | Records usually live in | What an agent most often takes over |
| --- | --- | --- |
| Restaurant, café, bar | Till or kitchen stock system, supplier and wholesale websites, booking system, a shared spreadsheet | Stock checks, supplier baskets, booking replies, rota reminders |
| Shop or online store | Store platform, stock sheet, courier and payment dashboards, a support inbox | Order questions, low-stock ordering, returns, product copy |
| Trades and construction | Quotes and invoices in an accounting app, a job diary, supplier portals, photos in chat | Quotes, material orders, job scheduling, invoice chasing |
| Clinic, salon, studio | Booking system, a reminders tool, an inbox | Booking changes, reminders, waiting lists, supply orders |
| Software or digital agency | A code host, a ticket board, a chat tool, test and release pipelines | Testing, issue triage, release notes, client updates |
| Professional services | Document folders, a practice or case system, email, a time sheet | Document preparation, deadline tracking, client correspondence |
| Property and lettings | A listings portal, a tenancy sheet, email, a maintenance log | Enquiry replies, viewing diaries, maintenance follow-up |
| School, charity, club | Mailing lists, a membership sheet, a calendar, forms | Newsletters, sign-ups, reminders, volunteer rotas |

## What the answer changes

- **A connected app with the needed operations**: the agent reads and writes
  there directly. Check the app in `connector_list` and its operations in the
  design reference before saying so.
- **A website with a login and no connector**: the agent can work through the
  cloud browser when that is granted. The person signs in themselves, and the
  agent's standing permission on that site is agreed separately.
- **A spreadsheet or documents**: the agent works on them in Nessie's
  Documents and Spreadsheets, or the person uploads what it should read.
- **Email only**: the agent works from a mailbox, its own or a connected one,
  and Email received starts its work.
- **Nothing written down**: the first job may be to start the record. Propose
  the sheet or the board the agent will keep.

A ticket source connected to a board, such as GitHub, Jira, Linear or Trello,
is not the same thing as an installed general-purpose app connector. Check
which one the team has before promising what the agent can read.
