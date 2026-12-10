import type { ToolSection } from './tool-sections.js'
import type { McpToolDefinition } from './tool-context.js'

/**
 * What a connected program learns before it runs a tool, built from the
 * section registry alone.
 *
 * Nothing here reads the connection's data, so every credential of the same
 * build gets the same bytes, which keeps a client's cached prefix stable. The
 * index never carries schemas: those come one tool at a time from
 * `nessie_tool_section_get {tools}`, because a whole section's schemas ran to
 * hundreds of kilobytes.
 */

/** A section's tools as names, titles and effects. */
export const toolIndex = (tools: readonly Pick<McpToolDefinition, 'name' | 'title' | 'effect'>[]) =>
  tools.map(({ name, title, effect }) => ({ name, title, effect }))

/** Where the input schemas went when a section's answer stopped carrying them. */
export const SCHEMAS_BY_NAME = 'Input schemas: nessie_tool_section_get with tools set to the names you need.'

export const sectionNotFound = (section: string) => ({
  code: 'MCP_TOOL_SECTION_NOT_FOUND',
  section,
  error: 'That section is unavailable. Use a section id from nessie_tool_section_list.',
})

/**
 * The handshake instructions: how to call, one line per section, then teams
 * and authority. The section lines are the registry's, so a section added,
 * renamed or switched off changes them without a hand edit.
 */
export const discoveryInstructions = (sections: readonly ToolSection[], multiTeam: boolean): string => [
  'Nessie is a team workspace. Its tools are grouped in sections:',
  ...sections.map(({ id, summary }) => `${id} — ${summary}`),
  'nessie_tool_section_get {section} lists a section’s tools; with {tools:[names]} it returns their effects and '
  + 'input schemas.',
  'Run a tool by passing its name and arguments to nessie_tool_run_read, _write or _delete, by its effect.',
  'Use nessie_team_list to find connected teams and nessie_team_target for a team endpoint.'
  + (multiTeam ? ' Pass teamId alongside name and arguments on every runner call.' : ''),
  'Tools run with the person’s access and the scopes they granted. Messaging customers, including sending '
  + 'newsletters, as well as spending and calls require clients_send.',
  'The person approves provider consent, enters passwords and secrets, pays at checkout, completes carrier '
  + 'verification, and answers requests for human approval.',
  'The person also creates public document links, publishes knowledge pages and hires recruits. Read receipts and '
  + 'typing indicators come from the person’s app.',
  'In Finance the person records money, signs off statements, issues invoices and credits and sends them; those '
  + 'tools answer with the page where they do it.',
].join('\n')
