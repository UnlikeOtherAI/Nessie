# MCP directory submissions

How Nessie's MCP server is found by agents that only know the domain, and how
it is listed in the MCP Registry, ChatGPT's plugin directory and Claude's
Connectors Directory. The listing files live in `infrastructure/mcp-listings/`;
`api/test/mcp-listings.test.ts` checks each against its official schema and
keeps it in step with `NESSIE_MCP_SERVER` (`api/src/mcp/server-identity.ts`).
How the server itself behaves is in
[paired agents](standards/paired-agents.md); how a person connects a client is
in [connecting MCP clients](connecting-mcp-clients.md).

Requirements were read from each vendor's documentation on 2026-10-19:
[OpenAI plugin submission](https://developers.openai.com/plugins/deploy/submission),
[Claude connector submission](https://claude.com/docs/connectors/building/submission),
[MCP Registry](https://github.com/modelcontextprotocol/registry/tree/main/docs).
They change; check them again before each submission.

## What is published

| Address | What it is | Source |
| --- | --- | --- |
| `https://nessie.works/mcp`, `https://api.nessie.works/mcp` | The MCP endpoint (streamable HTTP, OAuth 2.1 with dynamic client registration) | `api/src/routes/mcp-endpoint.ts`; the first is proxied by `infrastructure/docker/web-nginx.conf` |
| `https://nessie.works/.well-known/ai-catalog.json`, `https://api.nessie.works/.well-known/ai-catalog.json` | AI Catalog naming the Server Card (MCP Server Cards, SEP-2127) | `web/public/.well-known/ai-catalog.json`, `api/src/routes/mcp-discovery.ts` |
| `https://api.nessie.works/mcp/server-card` | Server Card: name `works.nessie/nessie`, version, endpoint, protocol versions | `api/src/routes/mcp-discovery.ts` |
| `https://api.nessie.works/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server` | How to sign in (RFC 9728, RFC 8414) | `api/src/routes/well-known-mcp-resource.ts` |
| `https://nessie.works/llms.txt` | The documentation, for a language model | `web/public/llms.txt` |
| `https://nessie.works/docs/connect` | The human guide every document above links to | `web/src/pages/connect.tsx` |
| `https://nessie.works/.well-known/mcp-registry-auth` | The MCP Registry's proof that we run `nessie.works` | `web/public/.well-known/mcp-registry-auth` |
| `https://nessie.works/.well-known/glama.json`, `https://api.nessie.works/.well-known/glama.json` | Glama's ownership claim for the `works.nessie` namespace and for the API host ([Glama](#glama)) | `web/public/.well-known/glama.json`; `NESSIE_GLAMA_CLAIM` on the API |
| `https://api.nessie.works/.well-known/openai-apps-challenge` | OpenAI's domain-verification token, once set | `NESSIE_OPENAI_APPS_CHALLENGE` |

To check production after a deploy:

```bash
curl -s https://nessie.works/.well-known/ai-catalog.json
curl -s https://api.nessie.works/mcp/server-card
curl -s https://nessie.works/.well-known/oauth-protected-resource/mcp | grep -o '"resource":"[^"]*"'
curl -si -X POST https://nessie.works/mcp | grep -i www-authenticate
```

The third should name `https://nessie.works/mcp` and the fourth
`https://nessie.works/.well-known/oauth-protected-resource`; the same requests
to `api.nessie.works` name the API's own address.

## Before any submission

Only the operator can do these, and every directory below needs at least one:

- **A reviewer account on nessie.works**, separate from any real person's.
  OpenAI requires that it works "without MFA approval, email or SMS codes,
  magic links, or private-network access", and both vendors ask for a fully
  populated account. Hosted Nessie signs in through UnlikeOtherAI
  (`authentication.unlikeotherai.com`); this repository does not show which
  sign-in methods that offers, so confirm an email-and-password sign-in with no
  second step works for the account before submitting. Fill it with what the
  test cases below use: a project with a **Website** board and a few tickets (including one in **In progress**),
  a document space, and a few open Clients conversations on a connected
  channel. Use sample data only.
- **Run the five ChatGPT test cases yourself** with that account, in ChatGPT
  and in Claude (Anthropic's **Test & launch** step asks you to confirm you
  ran every tool).
- **Legal pages.** `/terms` hides three placeholders until they are filled:
  the company registration number (IČO) and registered office, the VAT number,
  and how VAT applies to prices. OpenAI checks that public URLs "identify the
  same publisher as the submission", and both directories link these pages.
  `/privacy` covers MCP servers Nessie connects *to* but says nothing about AI
  apps that connect *to Nessie*: what Nessie keeps about a connection (the
  app's name, where it sends you back, its permissions and teams, when it was
  last used) and that what the app reads goes to that app's provider under
  their terms. That is legal text, so it is yours to write.

## MCP Registry

`works.nessie/nessie`, from `infrastructure/mcp-listings/mcp-registry/server.json`.
The registry proves the `works.nessie/*` namespace by checking that the key in
`https://nessie.works/.well-known/mcp-registry-auth` signed the login.

Versions are immutable: each publish needs a new `version`, which must also be
`NESSIE_MCP_SERVER.version` (the test enforces both). The private key behind
the published public key is not kept anywhere; publishing again starts with a
new pair:

```bash
openssl genpkey -algorithm Ed25519 -out key.pem
echo "v=MCPv1; k=ed25519; p=$(openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)" \
  > web/public/.well-known/mcp-registry-auth
# Commit, merge and deploy that file, and check it is live, then:
mcp-publisher login http --domain nessie.works \
  --private-key "$(openssl pkey -in key.pem -noout -text | grep -A3 'priv:' | tail -n +2 | tr -d ' :\n')"
mcp-publisher publish infrastructure/mcp-listings/mcp-registry/server.json
rm key.pem
```

`mcp-publisher` comes from the
[registry's releases](https://github.com/modelcontextprotocol/registry/releases).
Never commit the private key. Check the entry with
`curl -s "https://registry.modelcontextprotocol.io/v0/servers?search=works.nessie"`.

## Glama

Glama lists every MCP Registry entry as a connector, so Nessie appeared at
[glama.ai/mcp/connectors/works.nessie/nessie](https://glama.ai/mcp/connectors/works.nessie/nessie)
within a day of publishing, with no submission. Its badge is what the punkpeye
remote list requires on every entry.

Glama checks each connector's health by signing in and listing its tools.
Nessie needs a person's sign-in, so the listing reads **Unhealthy** until the
owner gives Glama a test profile, and only a verified owner can:

1. **Claim it.** Sign in at glama.ai, open the connector and choose **Claim
   ownership**. Glama shows a token, `glama_claim_` and 32 more characters.
   Publish it as `web/public/.well-known/glama.json`:

   ```json
   { "$schema": "https://glama.ai/mcp/schemas/connector.json", "claim": "glama_claim_…" }
   ```

   Then merge and deploy. It is served at `https://nessie.works/.well-known/glama.json`
   (published 2026-10-21; Glama also accepts the same token as a TXT record at
   `_glama-claim.nessie.works`). The claim panel offers the API host as a
   second domain; the API serves the same token there from
   `NESSIE_GLAMA_CLAIM`, set in `docker-compose.prod.yml`.
   By [Glama's schema](https://glama.ai/mcp/schemas/connector.json),
   verifying a domain covers every connector in the registry namespace named
   after it, here `works.nessie`. The token is tied to the Glama account and
   holds no personal information. Keep it published, or the claim lapses. A
   second account's token goes in as an array.
2. **Set the logo** in the connector's Admin. Glama manages logos and
   categories itself, never from the registry entry's `icons`, so upload
   `web/public/nessie-logo.png` (512 × 512). Name, description and URL sync
   from the MCP Registry entry, so change them there, in
   `NESSIE_MCP_SERVER` and `server.json`, rather than on Glama.
3. **Add a test profile** under the connector's Admin › Test Profile. Connect
   it with the same dedicated reviewer account the directories use, never a
   real person's, and allow the read permissions. A Nessie connection ends
   after 90 days whatever its refreshes (`AGENT_CREDENTIAL_TTL_MS`), so
   reconnect the test profile before then, or the listing turns unhealthy
   again.

## ChatGPT (OpenAI plugin directory)

The package is `infrastructure/mcp-listings/openai-plugin/`: `plugin.json`
(listing text, five positive and three negative review cases, release notes),
`mcp.json` (the one server, `https://api.nessie.works/mcp/chatgpt`), and the logo,
which the build takes from `web/public/nessie-logo.png`. For public submission,
the server entry declares OAuth with dynamic client registration under
`extensions.com.openai.auth`. Its three HTTPS URLs must match the production
authorization server metadata. Each public operation has its own name, input
schema and explicit read-only, destructive and open-world annotations. The five
positive review cases name the operations a reviewer can call directly.

The ChatGPT app covers projects and tickets, document drafts, spreadsheets,
read-only Dev activity and the six Clients areas. In Dev a person can ask
which machines are working on which tickets and check the recorded status.
In Clients they can read the inbox, prepare a follow-up,
work with contacts and CRM records, draft a campaign, and look up channels and
phone numbers. Sending to customers and purchasing phone numbers happen in
Nessie. The general MCP at `/mcp` keeps its existing catalogue for other clients.

1. **Who can submit.** An OpenAI platform organization owner, or a member
   with **Apps Management Write**. Complete individual or business
   verification in the organization settings; the directory shows that
   identity's name.
2. **Build the ZIP:** `infrastructure/mcp-listings/openai-plugin/build-zip.sh`
   writes `nessie-openai-plugin.zip` with the manifest at its root.
3. **Upload.** [Plugins](https://platform.openai.com/plugins) › **Upload new
   or existing plugin**, choose the developer identity, **Upload plugin**.
   The package name is `nessie-workspace` and its display name is **Nessie**.
   The earlier unpublished `nessie` draft points at the general MCP. OpenAI
   locks an existing app to its original MCP URL.
4. **Connect the server.** **MCPs** › Nessie › **Connect**. The portal shows a
   domain-verification token. Set `NESSIE_OPENAI_APPS_CHALLENGE` to it on the
   API (`infrastructure/compose/docker-compose.prod.yml` reads it from the
   host `.env`, [configuration](deployment/configuration.md)) and redeploy;
   the API then serves it at
   `https://api.nessie.works/.well-known/openai-apps-challenge`. Connect, sign
   in with the dedicated reviewer account. Select only the sample team and grant
   board and document read/write access and Clients read access for these cases.
   Wait for the tool scan and check it lists individual actions, including
   `nessie_project_list` and `nessie_clients_conversation_list`.
5. **Review details.** Under **Review information › Review details** enter the
   reviewer account, its sign-in URL (`https://nessie.works/login`) and steps.
   The test cases and release notes are imported from the ZIP and can only be
   changed there. Add the **demo video URL**: a recording of connecting Nessie
   in ChatGPT and running the five positive cases. Save the unlisted video URL
   in the dashboard and verify it plays in a signed-out browser.
6. **Submit for review**, answer the policy attestations, then **Publish
   plugin** once approved.

Changes to the server's tools are picked up from the server after
publication; a change to the listing text needs a new ZIP with a higher
`version`.

## Claude Connectors Directory

Submitted at [claude.ai/directory/manage](https://claude.ai/directory/manage) ›
**Submit new** › **MCP connector**, from any paid Claude plan. There is no
file to upload; these are the answers for each step.

**Connection.** `https://api.nessie.works/mcp`. One URL for everyone.

**Tools.** The directory syncs six tools. Section discovery provides tool
names, effects and schemas. Each runner has a title and effect annotations
for the client’s approval prompt. See [Tool sections](standards/paired-agents.md#tool-sections).

**Listing.**

- Name: `Nessie`
- One-liner (≤ 200): `Work in Nessie as yourself: create and move tickets, draft documents, and work your customer inbox, with only the permissions you choose.`
- Description (≤ 2,000): the `longDescription` in `plugin.json`, with
  "ChatGPT" read as "Claude".
- Categories (1–5): Productivity, Project management, Customer support, CRM,
  or the nearest the portal offers.
- Documentation URL: `https://nessie.works/docs/connect`
- Privacy policy URL: `https://nessie.works/privacy`
- Support contact: `hello@nessie.works`
- Icon: `web/public/nessie-logo.png` (512 × 512)
- Slug: `nessie`. Permanent once published.

**Use cases.** Turning a conversation into tickets on the right board and
moving them on; drafting documents and spreadsheets into a team's knowledge
spaces for a person to publish; summarising and working the customer inbox,
with replies only when the person allowed it. Users need a Nessie account at
nessie.works. It reads and writes.

**Company.** UnlikeOtherAI s.r.o., `https://nessie.works`, and a primary
contact for review updates.

**Authentication.** OAuth with dynamic client registration. Nessie does not
publish a client ID metadata document, so Claude registers itself.

**Data handling.** The API is Nessie's own. No personal health data, no
sponsored content.

**Test & launch.** The reviewer account and its steps: open
`https://app.nessie.works`, sign in, and when Claude opens Nessie's
**Connect a program** screen tick every permission and press **Allow**. Confirm
you ran every tool.

**Compliance.** Seven attestations: directory guidelines, first-party API
usage, financial transactions, AI media generation, prompt injection,
conversation data collection and public documentation. Read and answer each
yourself; they are legal statements.

After submission Anthropic scans it and lists it as a Community connector by
default. Escalations: `mcp-review@anthropic.com`.

## Community lists on GitHub

Checked 2026-10-19. Each list takes an entry by pull request from a fork, in
its own format. Nessie is hosted and closed-source, so lists that need a public
repository are closed to it:

- `punkpeye/awesome-mcp-servers` sends remote-only servers to its remote list.
- `MobinX/awesome-mcp-list` refuses website-only entries.
- `modelcontextprotocol/servers` retired its third-party list in favour of the
  MCP Registry, which is how Nessie gets there.
- `wong2/awesome-mcp-servers` closes every PR and takes submissions at
  [mcpservers.org/submit](https://mcpservers.org/submit). Use category
  Productivity, the docs URL, registry name `works.nessie/nessie`, and tick
  remote.

Publish to the MCP Registry before any of these.

**punkpeye/awesome-remote-mcp-servers**

The best fit, since it lists only hosted servers. `README.md`, under Project
Management, goes in alphabetical order, between monday.com and Orbit. Before
the PR:

- Nessie must be a Glama connector. It is, at
  `glama.ai/mcp/connectors/works.nessie/nessie`, picked up from the registry
  (see [Glama](#glama)).
- The account opening the PR must have starred the repository.
- The server must be "usable by anyone. Public sign-up is fine". nessie.works
  shows no sign-up link today, so confirm that first.

```markdown
- [Nessie](https://nessie.works/docs/connect) `https://api.nessie.works/mcp`
  [![Nessie MCP connector](https://glama.ai/mcp/connectors/works.nessie/nessie/badges/score.svg)](https://glama.ai/mcp/connectors/works.nessie/nessie)
  🔐 - Manage projects, boards and tickets, draft documents and spreadsheets, and run a customer inbox and CRM.
```

**TensorBlock/awesome-mcp-servers**

Append to the end of `docs/project--task-management.md`. It has no checks.

```markdown
- [Nessie](https://nessie.works/docs/connect): Manage projects, boards and tickets (comments, files, labels, checklists), draft documents and spreadsheets (publishing needs human approval), and run a customer inbox and CRM across email, SMS, Facebook, Instagram and website chat, with contacts, contact lists, newsletter campaigns and contact-form submissions. Six listed tools with section discovery. Endpoint: `https://api.nessie.works/mcp`. Transport: streamable-http. Auth: OAuth 2.1 with dynamic client registration, no API key. Proprietary hosted service. Official MCP Registry id: `works.nessie/nessie`.
```

**jaw9c/awesome-remote-mcp-servers**

In the `README.md` table, between Neon and Netlify. The PR description must
say why Nessie meets the quality criteria and how it is used in production.
External PRs have merged rarely since June.

```markdown
| Nessie | Project Management | `https://api.nessie.works/mcp` | OAuth2.1 | [UnlikeOtherAI](https://nessie.works) |
```

**YuzeHao2023/Awesome-MCP-Servers**

`README.md`, Official Servers, between GitHub and Notion. Merges are
infrequent.

```markdown
- Nessie — https://nessie.works (official hosted remote MCP at https://api.nessie.works/mcp, OAuth 2.1: projects, boards and tickets, document and spreadsheet drafts, customer inbox and CRM)
```

**yzfly/Awesome-MCP-ZH**

`README.md`, 🛠️ 效率工具与集成 (productivity tools and integrations),
between Make and Taskade MCP. Use the PR title `新增 Nessie 到 🛠️ 效率工具与集成`
("Add Nessie to productivity tools and integrations"). Its CONTRIBUTING says
it usually skips closed-source servers with no public source, but the section
already lists hosted official servers such as Tencent Docs and WPS 365. The
entry describes Nessie in Chinese (projects, boards and tickets; drafts that
need approval to publish; the customer inbox and CRM) and notes an official
remote endpoint with OAuth 2.1 and six listed tools for section discovery and calls.

```markdown
| [Nessie](https://nessie.works/docs/connect) | Nessie 官方远程 MCP：管理项目、看板与工单（评论、文件、标签、清单），起草文档与表格（发布需人工审批），处理客户收件箱与 CRM（邮件、短信、Facebook、Instagram、网站聊天、联系人、邮件营销）。 | 官方实现 (UnlikeOtherAI) 🎖️, 远程端点 ☁️ `https://api.nessie.works/mcp`, OAuth 2.1 授权（支持动态客户端注册，无需 API Key）, 列出六个工具，用于按分类查找和调用。 |
```
