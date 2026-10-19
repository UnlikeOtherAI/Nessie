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
  test cases below use: a project with a **Website** board and a few tickets,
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

## ChatGPT (OpenAI plugin directory)

The package is `infrastructure/mcp-listings/openai-plugin/`: `plugin.json`
(listing text, five positive and three negative review cases, release notes),
`mcp.json` (the one server, `https://api.nessie.works/mcp`), and the logo,
which the build takes from `web/public/nessie-logo.png`. `mcp.json` declares
no `auth` block: OAuth and dynamic registration are discovered from the
server, as OpenAI's own published plugins do, and the Agent Plugins schema has
no place for one.

1. **Who can submit.** An OpenAI platform organization owner, or a member
   with **Apps Management Write**. Complete individual or business
   verification in the organization settings; the directory shows that
   identity's name.
2. **Build the ZIP:** `infrastructure/mcp-listings/openai-plugin/build-zip.sh`
   writes `nessie-openai-plugin.zip` with the manifest at its root.
3. **Upload.** [Plugins](https://platform.openai.com/plugins) › **Upload new
   or existing plugin**, choose the developer identity, **Upload plugin**.
   Fix anything **Metadata & Skills** reports and upload again.
4. **Connect the server.** **MCPs** › Nessie › **Connect**. The portal shows a
   domain-verification token. Set `NESSIE_OPENAI_APPS_CHALLENGE` to it on the
   API (`infrastructure/compose/docker-compose.prod.yml` reads it from the
   host `.env`, [configuration](deployment/configuration.md)) and redeploy;
   the API then serves it at
   `https://api.nessie.works/.well-known/openai-apps-challenge`. Connect, sign
   in with the reviewer account, allow every permission including
   **Message customers**, and wait for the tool scan.
5. **Review details.** Under **Review information › Review details** enter the
   reviewer account, its sign-in URL (`https://app.nessie.works`) and steps.
   The test cases and release notes are imported from the ZIP and can only be
   changed there. Add the **demo video URL**: a recording of connecting Nessie
   in ChatGPT and running the five positive cases. It is required and is not
   in the package because none exists yet.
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

**Tools.** Synced from the server. Every tool has a `title` and `readOnlyHint`
or `destructiveHint`; the portal should flag none.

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

Lists such as the awesome-MCP-servers repositories take an entry by pull
request, each in its own format. An entry links `https://nessie.works/docs/connect`
and the endpoint, and names the server as hosted and closed-source where the
list asks; there is no public repository to link.
