<p align="center">
  <img src="assets/logo/nessie-mark.svg" width="112" height="112" alt="Nessie logo">
</p>

<h1 align="center">Nessie</h1>

<p align="center">
  <strong>The workspace where your team and AI agents get work done.</strong>
</p>

<p align="center">
  Conversations, clients, projects, documents, and connected computers.<br>
  From the first question to the finished work, together.
</p>

<p align="center">
  <a href="https://nessie.works/login">Nessie Cloud</a> &middot;
  <a href="https://nessie.works">Website</a> &middot;
  <a href="docs/self-hosting.md">Self-host</a> &middot;
  <a href="https://nessie.works/download">Downloads</a>
</p>

---

## Choose where to run Nessie

Use [Nessie Cloud](https://nessie.works/#pricing) for managed hosting, or
[self-host the complete platform](docs/self-hosting.md) with every feature,
unlimited users and unlimited agents. You cover your infrastructure and any
services you connect.

**Self-hosting is free for personal use and for organisations with consolidated
worldwide annual turnover up to and including €10 million.** Above that
threshold, organisations need a [paid annual commercial licence](mailto:hello@nessie.works?subject=Nessie%20commercial%20licence).

### Start on one machine

The source build requires read access to two private dependencies,
`deep.agent` and `remember.ninja`. [Check the prerequisites](docs/self-hosting.md)
before running these commands on Linux or macOS with Git, Bash, Node.js 24,
pnpm 10.22.0 and Docker Compose v2.

```sh
git clone --recurse-submodules https://github.com/UnlikeOtherAI/Nessie.git Nessie
cd Nessie
bash scripts/self-host.sh
```

Once Nessie is ready, follow the private setup link in
`~/.nessie/self-host/api.log` to create the first owner. Open
[localhost:5455](http://localhost:5455) on the same machine. Keep this
local installation off the public internet. See the [setup guide](docs/self-hosting.md)
for configuration, restart and server deployment requirements.

## Meet Nessie

Nessie brings people, AI agents, and everyday work into one shared workspace. Discuss an idea, turn it into a project, give agents the tools to help, and follow the result — with your conversations, clients, and knowledge in the same place.

**Built for development. Useful across your business.** Ship software, research a market, prepare a client response, organise operations, or keep your documentation current. Your agents work alongside the people who know the business.

## Build the team you need

Start with Nessie's built-in agents:

| Agent | A helping hand with… |
| --- | --- |
| **Personal Assistant** | Everyday questions, tasks, reminders, and work across your connected tools. |
| **Agent Designer** | Turning “I need help with…” into an agent or a whole team of specialists. |
| **Librarian** | Finding useful answers in the documents and knowledge your agents can access. |
| **Dashboard Designer** | Turning connected data into dashboards your project can use. |

Then create **your own specialists**: a development coordinator, sales researcher, account assistant, operations analyst, or editor. Give each a role, personality, instructions, knowledge, model, and tools. Talk to them privately or bring them into your team's channels.

For bigger jobs, agents can delegate to specialists and temporary helpers, collect their results, and carry the work forward. You can see who is working on what and step in when needed.

[Explore agent teams →](docs/standards/specialist-teams.md)

## Turn conversations into progress

Keep people and agents together in **channels, threads, and direct messages**. Ask where the context already lives, bring in the right colleague, and keep the answer with the discussion.

**Projects** bring conversations, ticket boards, documents, and dashboards together. Turn a request into a ticket, organise delivery, and let agents help move the work along. Use schedules, triggers, and workflows for jobs that need to happen again.

### Your computers, wherever they are

Connect a **Mac, Windows PC, or Linux machine anywhere with internet access** and put its tools to work from Nessie. Give agents access to the computers a project needs, with permissions you control.

Work with **Codex, Claude Code, and other development tools** through interactive sessions. Assign work, follow progress, send a correction, and review the result — using the tools and accounts on your connected machine.

[Connect a computer →](docs/running-the-apps/executor-cli.md) · [Interactive sessions →](docs/executor-protocol/host-coding-sessions.md)

## Keep your clients in the conversation

**Clients** brings customer communication and CRM into the workspace. Work through a shared inbox, see who owns each conversation, read its history, add an internal note, and reply through a connected shared mailbox.

Connect **DeepCRM or HubSpot** to keep customer context close to the conversation. Spend less time reconstructing who a customer is and more time helping them.

The Clients inbox, shared-mail controls, and CRM connection are available today. More messaging channels and automated customer replies are on the way. [See what's available →](docs/plans/2026-09-28-comms/implementation.md)

## Make your knowledge useful

Give your team's knowledge a home: **guides, research, uploaded files, and project documentation**. Find it in Knowledge or open it directly from a project's Docs tab. Agents can consult the documents they have access to and help maintain them with the tools you enable.

Their own instructions and supporting documents are visible and versioned, too. You can shape how an agent works as your needs change.

Connect apps and **MCP tools** to extend what agents can do. Enable **DeepWater** for deeper research, and bring connected data into project dashboards.

## Stay in control

Choose which conversations, documents, tools, and computers your agents can reach. Review approvals in context, inspect their activity, stop a running task, and manage usage and budgets.

## Start with something you want done

1. **[Open Nessie](https://nessie.works/login)** and meet your Personal Assistant.
2. **Create a project** and bring in your people, documents, and tickets.
3. **Ask Agent Designer for help** building the specialist you need.
4. **Connect your tools** — a mailbox, CRM, or computer — and get to work.

---

[Self-hosting](docs/self-hosting.md) · [Desktop and mobile](docs/running-the-apps/overview.md) · [Mobile UI screenshot catalogue](docs/design-system/mobile-ui/index.html) ([guide](docs/design-system/mobile-ui/README.md)) · [Development guide](AGENTS.md) · [Architecture](docs/architecture.md)

## Licence

Nessie is source-available under the [Nessie Source License 1.0 (NSL-1.0-ALv2)](LICENSE).
Offering a competing commercial product or service is prohibited, including
for paid licensees. Each version automatically becomes available under
Apache 2.0 two years after first publication. See the [licensing guide](docs/licensing.md).
