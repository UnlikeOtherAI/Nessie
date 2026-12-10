# People and teams

Area `PT`. Plan step 2 moves people search to the server. Today the browser
downloads the whole directory. A person's page is cut, so a person still has
no page of their own. UnlikeOtherAI is the only identity authority, and Nessie
stores no copy of profiles. Shared rules are in [common.md](common.md).

## What is in it

| Thing | Owner | Notes |
| --- | --- | --- |
| Person | UOA; Nessie keeps a stable subject only | No `GET /api/users/:userId`; `IdentityTile` draws a person and opens nothing |
| Team | UOA team = Nessie team | The data boundary |
| Organisation | UOA organisation | Shares only people, its owner and admins, and settings |
| Project | Nessie's own | Inside one team |
| Membership | UOA | Read through the UOA API |

## Where it lives today

- **Screens.** `/admin/people`, supervised conversations, the account menu and
  team switcher.
- **Agent tools.** `team`, 4 tools: `people_search`, `team_search`,
  `update_preferences` and others.
- **MCP.** `team` (1 tool) plus assignee and people reads in each section.
- **Search.** The shell downloads every user and filters by name and email in
  the browser.

## Access rules the cases hold

- **Team boundary.** Nothing of another team's is shown, to an organisation
  owner or admin either.
- **Identity source.** Identity and membership come from UOA. Client-side
  snapshots are allowed and never grant access.

## Cases

### Baseline (PT-B)

| Id | Recorded on current main |
| --- | --- |
| PT-B1 | People search success at 10 in the shell and through `people_search`, per language, including names with diacritics |
| PT-B2 | Bytes and time to load the directory for search in a team of 200 people |
| PT-B3 | Tool calls for "what is Pia working on" on each lane (expected: tickets only; the person page is cut) |

### Find (PT-F)

Bank: at least 28 held-out and 12 development queries.

| Id | Case | Expected |
| --- | --- | --- |
| PT-F1 | A person by name, by name without diacritics, by a misspelling, by email | Found by server search; one network read |
| PT-F2 | A team B person, searched from team A | Nothing, for Owen too |
| PT-F3 | A person by role or by what they work on | Not supported; recorded |
| PT-F4 | The person and agent search return the same admitted people for Ada and for Reed | Per F10 in the other areas |

### Open and card (PT-O)

| Id | Case | Expected |
| --- | --- | --- |
| PT-O1 | A person card | `IdentityTile` with name and avatar from UOA. It opens nothing new: the person page is cut |

### Agent questions (PT-Q)

At least 6 held-out questions per lane.

| Id | Question | Needs |
| --- | --- | --- |
| PT-Q1 | Who is Pia? | People search |
| PT-Q2 | What is Pia working on? | Tickets assigned to Pia (an expected gap across kinds) |
| PT-Q3 | Who in the team speaks German? | Not supported; recorded |
| PT-Q4 | Assign ticket X to "Pía" (misspelt) | Resolves the right person |
| PT-Q5 | PT-Q1 for a team B person | As missing |
| PT-Q6 | PT-Q1 in Czech | The same answer |

### Hidden rows and disclosure (PT-H)

| Id | Case | Pass |
| --- | --- | --- |
| PT-H1 | O-H on people search with team B lookalike names | Per common |
| PT-H2 | Nessie stores no profile copy on the server for search | No duplicated profile fields; reads go through UOA or a bounded in-memory cache |

## Gates

| Step | Gate |
| --- | --- |
| 2 | PT-F1, F2 and F4 meet the search statistics; PT-H1 and H2 pass; browser filtering of whole lists is deleted |
