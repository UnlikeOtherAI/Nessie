struct TemplateToolCategory: Identifiable {
  let id: String
  let label: String
  let detail: String
}

/// The tool categories an agent can be limited to, in the order and words of
/// `packages/schemas/src/tool-categories.ts`, which the web page shows as they are.
let templateToolCategories: [TemplateToolCategory] = [
  TemplateToolCategory(
    id: "conversation", label: "Conversation",
    detail: "Reading, writing and reacting to messages."),
  TemplateToolCategory(
    id: "channels", label: "Channels",
    detail: "Finding, joining and administering channels."),
  TemplateToolCategory(
    id: "knowledge", label: "Knowledge base",
    detail: "Reading and writing the knowledge base, its documents and comments."),
  TemplateToolCategory(
    id: "files", label: "Files & attachments",
    detail: "Reading and writing files and message attachments."),
  TemplateToolCategory(
    id: "spreadsheets", label: "Spreadsheets",
    detail: "Reading and editing spreadsheets: cells, formulas, sheets, sorting and filters."),
  TemplateToolCategory(
    id: "tables", label: "Tables",
    detail: "Keep the team's lists in tables with typed columns: filter, count, add and change rows."),
  TemplateToolCategory(
    id: "web", label: "Web & research",
    detail: "Searching and fetching from the public web, and deep research."),
  TemplateToolCategory(
    id: "browser", label: "Browser",
    detail: "Open pages, observe content, and interact in an authorized browser session."),
  TemplateToolCategory(
    id: "email-calendar", label: "Email & calendar",
    detail: "Find and read personal mail, send replies, and use calendar and contacts through connected "
      + "accounts."),
  TemplateToolCategory(
    id: "agent-mailbox", label: "Agent mailbox",
    detail: "Sending and reading mail at the agent’s own address."),
  TemplateToolCategory(
    id: "clients", label: "Clients",
    detail: "Read and answer customer conversations on the channels this agent has been added to."),
  TemplateToolCategory(
    id: "social", label: "Public comments",
    detail: "Read and answer public comments on the Facebook Pages and Instagram accounts this agent answers."),
  TemplateToolCategory(
    id: "newsletter", label: "Newsletter",
    detail: "Preparing newsletter campaigns and their emails, and reading what their recipients did."),
  TemplateToolCategory(
    id: "calls", label: "Calls",
    detail: "Creating meeting links and ringing a channel."),
  TemplateToolCategory(
    id: "scheduling", label: "Schedules and triggers",
    detail: "Running work later, or on a repeating schedule."),
  TemplateToolCategory(
    id: "todos", label: "To-dos",
    detail: "Keeping and advancing a tracked checklist."),
  TemplateToolCategory(
    id: "projects", label: "Projects & tickets",
    detail: "Creating projects and managing the tickets on their boards."),
  TemplateToolCategory(
    id: "agents", label: "Agents & delegation",
    detail: "Creating agents, binding them to channels, and delegating work."),
  TemplateToolCategory(
    id: "apps", label: "Apps & connectors",
    detail: "Installing and authorising third-party apps and connectors."),
  TemplateToolCategory(
    id: "executors", label: "Computers",
    detail: "Pairing and controlling machines that run work locally."),
  TemplateToolCategory(
    id: "coding-sessions", label: "Coding sessions",
    detail: "Reading and controlling coding sessions."),
  TemplateToolCategory(
    id: "dashboards", label: "Dashboards",
    detail: "Building and reading dashboards and their widgets."),
  TemplateToolCategory(
    id: "workflows", label: "Workflows",
    detail: "Recording, previewing and carrying state through workflows."),
  TemplateToolCategory(
    id: "team", label: "People & team",
    detail: "Searching the team directory and changing preferences.")
]
