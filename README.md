<p align="center">
  <img src="assets/logo/nessie-mark.svg" width="112" height="112" alt="Nessie logo">
</p>

<h1 align="center">Nessie</h1>

<p align="center">
  <strong>A shared workspace for people, AI agents, and the work they do together.</strong>
</p>

<p align="center">
  Conversations, clients, projects, documents, and connected computers.<br>
  From the first question to the finished work, in one place.
</p>

<p align="center">
  <a href="https://app.nessie.works">Open Nessie</a> &middot;
  <a href="https://nessie.works">Website</a> &middot;
  <a href="docs/deployment.md">Self-host</a> &middot;
  <a href="https://github.com/UnlikeOtherAI/Nessie/releases">Downloads</a>
</p>

---

## What is Nessie?

Nessie brings your team and its AI agents into the same workspace. Talk in channels and private conversations, organise projects, work with clients, and keep the documents behind every decision close to the work.

Give an agent a responsibility, the knowledge it needs, and access to the right tools. It can research a question, prepare a document, update a ticket, coordinate specialists, or work on a connected computer — then bring the result back to the conversation.

**Built for software development and the wider business around it.** Engineering teams can coordinate delivery across remote machines. Agencies, sales teams, operations teams, and other knowledge workers can use the same workspace to communicate, research, document, and follow through.

<p align="center">
  <a href="web/public/screenshots/hero-team.png">
    <img src="web/public/screenshots/hero-team.png" width="100%" alt="Nessie workspace showing people and their agents together">
  </a>
</p>

## Your team, with agents alongside it

Start with Nessie's built-in assistants, then create specialists for the way your business works.

| Agent | What it helps you do |
| --- | --- |
| **Personal Assistant** | Get work moving from a private conversation: find information, manage tasks and reminders, and act through the tools and accounts you connect. |
| **Agent Designer** | Describe the help you need and turn it into an agent with a role, instructions, model, knowledge, and appropriate tool access. Build reusable teams of specialists. |
| **Librarian** | Search the knowledge your agents can access, read relevant documents, and bring useful answers back into the conversation. |
| **Dashboard Designer** | Turn a question about your data into a project dashboard, using supported API sources and the same dashboard you can open and edit yourself. |

**Your own agents can take on your own roles:** a development coordinator, sales researcher, account assistant, operations analyst, editor, or any other specialist your work calls for. Give each its own instructions, personality, documents, model, and tools. Keep it personal or bring it into the team conversations where it belongs.

For larger jobs, a coordinator can assign work to reusable specialists and temporary helpers, collect their results, and continue. See the team and its assignments in **Sub-agents**. Schedules, triggers, and workflows let agreed work happen again without starting from scratch each time.

[Explore agent teams](docs/standards/specialist-teams.md) · [Agent documents and instructions](docs/standards/agent-documents.md)

## Conversations that lead to finished work

Channels, threads, and direct messages give people and agents a shared place to work. Ask a question where the context already lives, involve the right colleague, and keep the discussion with the result.

- **Work together:** bring people and agents into project conversations, with replies and handoffs in the same thread.
- **Keep momentum:** turn follow-ups into tickets, reminders, scheduled work, and repeatable workflows.
- **Stay involved:** answer an agent's question, review an approval, or stop a running task from the conversation.

## Clients, communication, and CRM

**Clients** brings customer conversations and customer context into Nessie. Work through a shared inbox, see who owns a conversation, read its history, add internal notes, and reply through a configured shared mailbox. Your existing **Mailboxes** reader stays within reach.

Choose **DeepCRM** or connect **HubSpot** for customer records in the same workspace. DeepCRM runs as a separate service; self-hosted installations connect to their own configured service.

The current release covers the Clients inbox, shared-mail controls, and CRM connection. Additional messaging channels and automated customer replies are being developed; the [Clients delivery record](docs/plans/2026-09-28-comms/implementation.md) tracks availability.

## Projects that can reach your computers

A project keeps its conversations, ticket boards, documents, and dashboards together. Turn a request into a ticket, organise the work on a board, and give people and agents a common place to follow delivery.

**Connect a computer anywhere with internet access.** Nessie's executor connects your Mac, Windows PC, or Linux machine to the workspace, so authorised agents can work with the files, commands, and tools you make available. Share a machine with a project or team to support its work.

On your own private computer, agents can also drive **interactive Codex and Claude Code sessions**: give them an assignment, follow their progress, send follow-ups, and review what changed. These sessions use the development tools and accounts already on that machine. Interactive terminals extend this to other permitted command-line tools, with a live terminal view in Nessie.

Project ticket execution and personal coding sessions have different access rules. Host coding and terminal sessions are available to the private computer's pairing owner; they are not automatically shared with everyone on a project. You control folders and commands locally on each computer.

[Connect a computer](docs/running-the-apps/executor-cli.md) · [Pairing and sharing](docs/executor-pairing.md) · [Coding sessions](docs/executor-protocol/host-coding-sessions.md) · [Live terminals](docs/executor-protocol/terminal-sessions.md)

## Knowledge that stays with the work

Keep guides, research, uploaded files, and project documentation in **Knowledge**. Browse folders, search for what you need, and open the same documents from a project's **Docs** tab.

Agents can read the knowledge they have access to and use it in their work. Their own instructions and supporting documents live in visible, versioned files, so you can understand and change how they operate. Authorised tools let them help maintain documentation as well as consult it.

Connect external services through apps and **MCP** to give agents useful tools. Enable **DeepWater** for deeper research when a task needs it, and use dashboards to make connected data useful to the team.

## You decide the reach

- **Access follows the work.** People and agents have defined access to conversations, documents, tools, and computers.
- **Approvals stay in context.** Review requests in the conversation where the work is happening.
- **Activity stays visible.** Inspect agent runs, review their actions, and manage usage and budgets.
- **Hosting is your choice.** Use the hosted service or run Nessie on your own infrastructure.

## Get started

1. **[Open Nessie](https://app.nessie.works)** and start a conversation with your Personal Assistant.
2. **Create a project** for a real piece of work. Bring in the people, documents, and tickets it needs.
3. **Ask Agent Designer for help** building the agent or specialist team you want.
4. **Connect the tools you use.** Add a CRM or mailbox for client work, or pair a computer for development and local tasks.

| Looking for… | Start here |
| --- | --- |
| Your own Nessie installation | [Self-hosting and deployment](docs/deployment.md) |
| Desktop and mobile apps | [Downloads](https://github.com/UnlikeOtherAI/Nessie/releases) · [Platform guides](docs/running-the-apps/overview.md) |
| Work on a connected computer | [Executor installation](docs/running-the-apps/executor-cli.md) |
| Development and contributions | [Architecture](docs/architecture.md) · [Agent and contributor standards](AGENTS.md) · [Testing](docs/standards/testing.md) |
| License terms | [LICENSE](LICENSE) · [Licensing guide](docs/licensing.md) |

Nessie is source-available under **FSL-1.1-ALv2**.
