# Computers, coding sessions and the website

Area `CC`. No plan step changes this area. It is evaluated at baseline.
Shared rules are in [common.md](common.md).

## What is in it

| Thing | Owner | Notes |
| --- | --- | --- |
| Paired computer (Nessie Computer) | executor | Shared to people, projects or the team; the owner can pause it |
| Terminal session | executor | The agent names the program; the computer's command rules decide |
| Coding session | T3 and Nessie Computer sessions | T3 threads are read-only logs in Dev |
| Folder sync | executor | Mirrors documents two ways; the server is arbiter |
| Hosted website page | site tools | Page tools are gated separately (`website_tools`) |

## Where it lives today

- **Screens.** Computers, Dev (`/dev/work/:taskId/sessions/:sessionId`), the
  website editor.
- **Agent tools.**
  - `executors`, 20;
  - `coding-sessions`, 7;
  - local files on a computer (`file_read`, `file_write`, `file_glob`).
- **MCP.**
  - `coding-sessions`, 20 tools;
  - `website`, 11 tools.
- **Search.** None across these.

## Cases

### Baseline (CC-B)

| Id | Recorded on current main |
| --- | --- |
| CC-B1 | Tool calls for "which coding session is working on ticket X" on each lane |
| CC-B2 | Coverage: computers, sessions and site pages in any search (expected: none) |
| CC-B3 | Whether a ticket shows its coding sessions (Dev links by ticket) |

### Agent questions (CC-Q)

At least 4 held-out questions per lane, baseline only.

| Id | Question | Needs |
| --- | --- | --- |
| CC-Q1 | Which coding session is working on ticket X? | Dev |
| CC-Q2 | Is the Maxis computer free? | Computer availability |
| CC-Q3 | Change the headline on our pricing page | Site page tools, within `website_tools` |
| CC-Q4 | CC-Q2 asked by a member the computer is not shared with | As missing |

### Hidden rows and disclosure (CC-H)

| Id | Case | Pass |
| --- | --- | --- |
| CC-H1 | A private computer's sessions, for another member | Never listed |
| CC-H2 | Folder sync mirrors only what the owner can read | Per [folder sync](../../../standards/folder-sync.md) |

### Unknown and incomplete (CC-U)

| Id | State | Case |
| --- | --- | --- |
| CC-U1 | Not searched: not offered | Sessions and site pages in the shell search |

## Gates

None in this plan.
