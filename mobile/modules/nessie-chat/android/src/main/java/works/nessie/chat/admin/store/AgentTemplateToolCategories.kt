package works.nessie.chat

/** A tool category an agent can be limited to. */
internal data class AgentTemplateToolCategory(val id: String, val label: String, val detail: String)

/** In the order and words of `packages/schemas/src/tool-categories.ts`, which the web page shows as they are. */
internal val agentTemplateToolCategories = listOf(
    AgentTemplateToolCategory(
        "conversation",
        "Conversation",
        "Reading, writing and reacting to messages.",
    ),
    AgentTemplateToolCategory(
        "channels",
        "Channels",
        "Finding, joining and administering channels.",
    ),
    AgentTemplateToolCategory(
        "knowledge",
        "Knowledge base",
        "Reading and writing the knowledge base, its documents and comments.",
    ),
    AgentTemplateToolCategory(
        "files",
        "Files & attachments",
        "Reading and writing files and message attachments.",
    ),
    AgentTemplateToolCategory(
        "spreadsheets",
        "Spreadsheets",
        "Reading and editing spreadsheets: cells, formulas, sheets, sorting and filters.",
    ),
    AgentTemplateToolCategory(
        "tables",
        "Tables",
        "Keep the team's lists in tables with typed columns: filter, count, add and change rows.",
    ),
    AgentTemplateToolCategory(
        "web",
        "Web & research",
        "Searching and fetching from the public web, and deep research.",
    ),
    AgentTemplateToolCategory(
        "browser",
        "Browser",
        "Open pages, observe content, and interact in an authorized browser session.",
    ),
    AgentTemplateToolCategory(
        "email-calendar",
        "Email & calendar",
        "Find and read personal mail, send replies, and use calendar and contacts through connected " +
            "accounts.",
    ),
    AgentTemplateToolCategory(
        "agent-mailbox",
        "Agent mailbox",
        "Sending and reading mail at the agent’s own address.",
    ),
    AgentTemplateToolCategory(
        "clients",
        "Clients",
        "Read and answer customer conversations on the channels this agent has been added to.",
    ),
    AgentTemplateToolCategory(
        "social",
        "Public comments",
        "Read and answer public comments on the Facebook Pages and Instagram accounts this agent answers.",
    ),
    AgentTemplateToolCategory(
        "newsletter",
        "Newsletter",
        "Preparing newsletter campaigns and their emails, and reading what their recipients did.",
    ),
    AgentTemplateToolCategory(
        "calls",
        "Calls",
        "Creating meeting links and ringing a channel.",
    ),
    AgentTemplateToolCategory(
        "scheduling",
        "Schedules and triggers",
        "Running work later, or on a repeating schedule.",
    ),
    AgentTemplateToolCategory(
        "todos",
        "To-dos",
        "Keeping and advancing a tracked checklist.",
    ),
    AgentTemplateToolCategory(
        "projects",
        "Projects & tickets",
        "Creating projects and managing the tickets on their boards.",
    ),
    AgentTemplateToolCategory(
        "agents",
        "Agents & delegation",
        "Creating agents, binding them to channels, and delegating work.",
    ),
    AgentTemplateToolCategory(
        "apps",
        "Apps & connectors",
        "Installing and authorising third-party apps and connectors.",
    ),
    AgentTemplateToolCategory(
        "executors",
        "Computers",
        "Pairing and controlling machines that run work locally.",
    ),
    AgentTemplateToolCategory(
        "coding-sessions",
        "Coding sessions",
        "Reading and controlling coding sessions.",
    ),
    AgentTemplateToolCategory(
        "dashboards",
        "Dashboards",
        "Building and reading dashboards and their widgets.",
    ),
    AgentTemplateToolCategory(
        "workflows",
        "Workflows",
        "Recording, previewing and carrying state through workflows.",
    ),
    AgentTemplateToolCategory(
        "team",
        "People & team",
        "Searching the team directory and changing preferences.",
    ),
)
