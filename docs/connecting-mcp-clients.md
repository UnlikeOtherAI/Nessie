# Connecting ChatGPT, Claude and other MCP clients to Nessie

Nessie is a remote MCP server. A program you connect works in Nessie **as
you**: it reaches exactly the boards, tickets and documents you can reach in
the teams you allow it into, never more, and it cannot publish a document on
its own — publishing comes back to you as an approval.

The server address is the API origin's `/mcp` — on the hosted service:

```text
https://api.nessie.works/mcp
```

Every client below signs in the same way. It opens Nessie in your browser, you
see **Connect a program** on your Security page (Settings › Security ›
Programs), you choose what it may do, and you press **Allow**. The program is
then listed under Programs, where you can open it and revoke it at any time.

The authorization server behind this is described in
[the paired-agents standard](standards/paired-agents.md) → "Two ways in, one
decision". This page is only about connecting.

## Before you connect

- **Choose its teams.** A connection always works in the team you are in
  when you press Allow. The screen also lists your other teams in the same
  organisation; tick the ones it should reach too. After Allow, Nessie opens
  each of them in turn to add it — you will see it switch — then returns you
  to the team you started in and sends you back to the program. If a team
  needs you to sign in to it again, you can carry on without it. A team in a
  different organisation needs its own connection.
- **Document access needs an SSO sign-in.** On a deployment that signs its
  model calls, granting the document permissions requires that you signed in
  to Nessie through UnlikeOtherAI. The consent screen says so if it applies.
- **An organisation can turn this off.** Admin › Security › Programs signed in
  as people holds the switch, and lists every connection in the organisation.

## ChatGPT

Custom MCP servers are added in ChatGPT's **Developer mode** (Plus, Pro,
Business, Enterprise and Edu; on a managed workspace an admin decides). OpenAI
moves these menus often, so follow
[OpenAI's current instructions](https://help.openai.com/en/articles/12584461-developer-mode-apps-and-full-mcp-connectors-in-chatgpt-beta)
for where the controls are, and fill them in with:

- **Server URL:** `https://api.nessie.works/mcp`
- **Authentication:** OAuth. Nothing else is needed: ChatGPT registers itself
  with Nessie automatically.

ChatGPT then sends you to Nessie to allow it, and scans the tools. Reading
tools are marked read-only; ChatGPT asks before running anything that changes
a ticket or a document.

## Claude (claude.ai and the Claude apps)

Settings › Connectors › **Add custom connector**, with the URL
`https://api.nessie.works/mcp`. Leave the OAuth client fields empty; Claude
registers itself. On a Team or Enterprise plan an owner adds the connector
first, then each person connects it from their own Settings › Connectors.
Anthropic's guide:
[custom connectors](https://claude.com/docs/connectors/custom/remote-mcp).

## Claude Code

```bash
claude mcp add --transport http nessie https://api.nessie.works/mcp
```

Then run `/mcp` in a session (or `claude mcp login nessie`) and choose to
authenticate; Claude Code opens the browser for you. Do not pass an
`Authorization` header — Claude Code reports a rejected header as a failed
connection instead of signing in.

## Codex

```bash
codex mcp add nessie --url https://api.nessie.works/mcp
codex mcp login nessie
```

## Agents with no browser

A CLI agent that cannot open a browser uses the device grant instead: it calls
`POST /mcp/auth/device`, prints a link and a short code, and you allow it on
the same Programs page. The protected-resource document at
`/.well-known/oauth-protected-resource` names those endpoints under
`x-nessie-device-authorization`.

## What a connected program can do

Start a conversation with something like "list my Nessie projects". The tools
are named `nessie_<surface>_<verb>`:

- **Teams:** on a connection to more than one team, `nessie_team_list` names
  them and every other tool takes the `teamId` it works in. Nothing moves
  between teams in one call.

- **Tickets:** `nessie_project_list` → `nessie_board_list` →
  `nessie_board_get`, then `nessie_task_create`, `nessie_task_update`,
  `nessie_task_move`, comments, files, labels, ticket types and checklists.
- **Documents:** `nessie_space_list` → `nessie_doc_list`, then
  `nessie_doc_get`, `nessie_doc_create`, `nessie_doc_update` (drafts), and
  `nessie_doc_publish`, which asks you to approve publishing. A document
  created without naming a space goes to your own My Docs.
- **Spreadsheets:** `nessie_sheet_create`, `nessie_sheet_export`.
- **Clients:** `nessie_clients_conversation_list` → `nessie_clients_conversation_get`,
  then notes, claiming, assigning and closing conversations; contacts and
  contact lists; newsletter campaigns (prepared here, sent by a person in
  Nessie) and contact form submissions. **Message customers** — replying, or a
  first email or text — is its own permission and starts unticked; a program
  can only reply on a conversation assigned to you, so claim it first.

## When it stops working

- **"Connect Nessie again."** The connection reached the date you agreed to
  (90 days), was revoked, or you used "sign out everywhere". Remove Nessie from
  the program and add it again.
- **"This connection request has expired or was already answered."** You took
  longer than ten minutes to decide, or the link was used. Start connecting
  again from the program.
- **A tool says a permission is missing.** The program asks for what you did
  not tick when you allowed it. Revoke it under Programs and connect again,
  ticking that permission. A program connected before Clients was available
  has no Clients permissions; connect it again to add them.
- **"This connection can no longer reach the team …"** You left that team, or
  UnlikeOtherAI no longer lists you in it. The connection's other teams keep
  working; connect again to add the team back.
