import { buildBrowserbaseSetupPrompt } from '@nessie/runtime'
import type { GlobalAgentExecutorFacts } from '@nessie/executor-manage'

import {
  executorSection,
  type GlobalAgentCatalogueWriteSurface,
} from './global-agent-executor-catalogue.js'
import {
  modelCatalogueSection,
  type GlobalAgentModelCatalogueFacts,
} from './global-agent-model-catalogue.js'
import { avatarLine, parametersSection, WRITE_SURFACE_LINE } from './global-agent-catalogue-parameters.js'
import { proposalCardSection } from './global-agent-proposal-card-catalogue.js'
import {
  documentTriggerFactsSection,
  ticketWorkFactsSection,
  triggerCatalogueSection,
} from './global-agent-trigger-catalogue.js'

import type {
  AgentToolCatalog,
  AgentToolCatalogEntry,
  AgentToolCatalogRestrictedEntry,
  AgentToolRestriction,
} from './agent-tool-catalog.js'
import { deepCrmCatalogueGroupLines, isDeepCrmCatalogueEntry } from './deepcrm-catalogue.js'

/**
 * The Agent Designer's authority: the complete catalogue of what an agent can
 * be, GENERATED from the same sources the product itself reads.
 *
 * Hand-written prose about parameters or tool lists is forbidden here. Every
 * enum below comes from the contract that validates it, every tool from
 * `BUILTIN_TOOL_DEFINITIONS` plus this organisation's live registry rows, and
 * every model from the same two sources the model picker reads — the
 * deployment's Ledger catalogue and the person's own linked plans
 * (`global-agent-model-catalogue.ts`) — so a tool or a
 * field added anywhere is in the Designer's knowledge the deploy it ships,
 * rather than the next time somebody remembers to edit a prompt. This is the
 * same discipline as the research-routing and agent-documents blocks; it is
 * bigger only because the subject is.
 *
 * It lives in `@nessie/team-admin` because the Designer has two faces and
 * one brain: the worker assembles it for a run in the home DM, and the API
 * assembles it for the Design Assistant on the agent page. `api/src/services/*` is
 * unreachable from the worker and vice versa, so a builder in either process
 * would have become two personas within a release (D9).
 *
 * Spec: docs/plans/2026-09-02-agent-designer-global-agent.md (D5, D9).
 */

export type GlobalAgentCatalogueFacts = GlobalAgentModelCatalogueFacts & {
  /**
   * Every executor the requesting person is entitled to see, with the detail
   * their own access affords. Three states, exactly as `models` has them and
   * for the same reason: `null` is "could not be read just now" and is said
   * out loud rather than guessed at, `[]` is "this deployment has none you can
   * reach", and an array is the live list. This is the ONLY way the page's
   * sidebar face ever learns an executor exists — it holds no read tools.
   */
  /**
   * The look this person's generated portraits are drawn in.
   *
   * Three states, deliberately: a string is the style in force, `null` is
   * "resolved, and nobody has chosen one", and **absent** is "this face did
   * not resolve it" — the page's sidebar fills a form and draws no pictures.
   * Collapsing absent into null would have the block tell the model somebody
   * has never chosen a style when they have.
   */
  avatarStyle?: string | null
  /**
   * How this face of the Designer actually changes an agent, which decides the
   * one closing instruction. The two transports genuinely differ — the DM holds
   * the write tools, the sidebar drives the open form control-by-control — and
   * saying so is the difference between a truthful capability claim and the
   * "never imply you did work you did not do" rule being broken by the prompt
   * itself.
   */
  writeSurface: GlobalAgentCatalogueWriteSurface
  /**
   * The protected-access verbs this run resolved. Absent is "none", which is
   * what every face that only advises should say.
   */
  protectedAccess?: GlobalAgentProtectedAccessFacts
  /**
   * Every tool id this run actually resolved, so a restricted entry that IS
   * one of this face's own verbs is never described as somebody else's.
   *
   * The restricted list answers "what can a designed agent be given", and
   * "`executor_agent_grant_prepare` — Personal Assistant only" is a true
   * answer to that question. But the same line, read by the face that holds
   * the verb through identity delegation, is a false answer to "what can I do
   * here" — and the Designer believed it, telling a person executor grants
   * were the Personal Assistant's business while the tool sat in its own
   * schema array. Same failure, same remedy as `protectedAccess`: whether a
   * verb is "not yours" is a property of the face reading the block, so the
   * split is made from what the run resolved, never from the tool alone.
   * Absent is "this face holds nothing", the right answer for the page
   * sidebar and the shared-channel face.
   */
  heldToolIds?: ReadonlySet<string>
} & {
  catalogue: AgentToolCatalog
  executors: GlobalAgentExecutorFacts[] | null
}

const bullet = (line: string): string => `- ${line}`

const describeTool = (entry: AgentToolCatalogEntry): string =>
  bullet(
    `${entry.key} (${entry.label}) — ${entry.summary} `
    + `[${entry.allowMode ? 'off by default; set true' : 'on by default; set false to remove'}`
    + `${entry.projectChannelOnly ? '; works only in the project channels it is bound to' : ''}`
    + `${entry.requiresTodos ? '; needs enabled to-dos; built-in agents use requester-private home inventory' : ''}]`,
  )

const RESTRICTION_LABEL: Record<AgentToolRestriction, string> = {
  built_in_specialist_only: 'reserved for Nessie\'s built-in specialists',
  explicit_grant: 'organisation owner or admin approval required (the agent page\'s Access tab or an app access surface)',
  personal_assistant_only: 'Personal Assistant only',
  turned_off: 'switched off for this organisation (an owner or admin turns it back on in the tool registry)',
  machine_operation: 'a computer operation, granted with that computer\'s access (Allow access), never a policy key',
  app_tool_inactive: 'app tool not active yet (awaiting review or switched off)',
}

const describeRestricted = (entry: AgentToolCatalogRestrictedEntry): string =>
  bullet(`${entry.key} — ${RESTRICTION_LABEL[entry.restriction]}`)

const describeGrantable = (entry: AgentToolCatalogRestrictedEntry): string =>
  bullet(`${entry.key} (${entry.label}) — ${entry.summary}`)

/**
 * The protected-access verbs this particular run holds.
 *
 * Whether an explicit-grant tool is "yours to give" is not a property of the
 * tool — it is a property of the agent reading this block. The Designer's own
 * home DM resolves the three verbs below and can grant with the person's
 * authority; the same catalogue rendered for a shared-channel face, or for any
 * other agent, resolves none of them and must keep pointing at the owner
 * surfaces. One blanket sentence cannot be true for both, and the blanket
 * "nobody can do this from here" is what had the Designer refuse work it was
 * holding the tools for.
 */
export type GlobalAgentProtectedAccessFacts = {
  /** `agent_deepwater_access_set` — the complete DeepWater bundle. */
  canSetDeepWater: boolean
  /** `agent_tool_access_inspect` — read the target agent's grants. */
  canInspect: boolean
  /** `agent_tool_access_set` — grant or revoke one protected tool. */
  canSet: boolean
}

const NO_PROTECTED_ACCESS: GlobalAgentProtectedAccessFacts = {
  canInspect: false,
  canSet: false,
  canSetDeepWater: false,
}

/**
 * How to actually use the grant verbs, stated only to a face that holds them.
 * Every line here is a fact the handlers enforce: the owner check in
 * `requireOrganizationAdminMember`, the registry-id argument, DeepWater's all-or-nothing
 * bundle, and the executor carve-out.
 */
const protectedGrantSection = (
  access: GlobalAgentProtectedAccessFacts,
): string[] => [
  'Explicit-grant tools you can grant yourself, with the person\'s own '
  + 'authority:',
  ...(access.canInspect
    ? [bullet(
        'agent_tool_access_inspect(agentId) first — it returns the exact '
        + 'registry id of every protected builtin and connected-app tool, and '
        + 'whether the agent already has it. Never guess an id.',
      )]
    : []),
  ...(access.canSet
    ? [bullet(
        'agent_tool_access_set(agentId, toolRegistryEntryId, enabled) grants or '
        + 'revokes one of them — browser tools and connector tools included. '
        + 'Give toolRegistryEntryIds (up to 100) instead of toolRegistryEntryId '
        + 'to move several at once, all or none — a DeepCRM group, for instance.',
      )]
    : []),
  ...(access.canSetDeepWater
    ? [bullet(
        'agent_deepwater_access_set(agentId, teamId, enabled) is the shortcut '
        + 'that moves the whole DeepWater research bundle at once, and it '
        + 'needs DeepWater ready for that team — the tool says so when it is '
        + 'not. DeepWater is an ordinary explicit-grant tool otherwise: '
        + 'agent_tool_access_set gives one of its tools to any agent, exactly '
        + 'like a connector. Revoking one is refused while another still '
        + 'depends on it.',
      )]
    : []),
  ...(access.canSet
    ? [bullet(
        'project_operator is a capability rather than a tool: granted, it lets '
        + 'an agent such as a CTO set up projects, channels, boards and their '
        + 'columns, labels, document spaces, triggers and workflows for the '
        + 'person talking to it in a project channel it is in, as that person. '
        + 'It never works on a trigger, a schedule or ticket work. Grant it '
        + 'only to an agent meant to do setup. project_creator is its narrow '
        + 'sibling: it only creates a new project, by name, as the person talking '
        + 'to it, in their direct conversation with it or a project channel it is in.',
      )]
    : []),
  bullet(
    'These act as the person asking, so they are refused unless that person is '
    + 'an organisation owner. If the tool refuses, say what it said. Do not '
    + 'send an owner or admin to the agent page\'s Access tab for work you can do here.',
  ),
  bullet(
    'Executor logical tools are the exception: they are managed from the '
    + 'Executors access controls, not by these verbs.',
  ),
]

const neverSection = (
  access: GlobalAgentProtectedAccessFacts,
): string[] => [
  'What nobody can do from here, stated as facts rather than preferences:',
  // Only true for a face without the grant verbs. With them, the grant section
  // above says how — and repeating this bullet there would be the prompt
  // telling the agent it cannot do the thing it is holding the tool for.
  ...(access.canSet
    ? []
    : [bullet(
        'Explicit-grant tools (deep research, DeepWater, browser, mailbox and '
        + 'calendar, and any connector marked as needing a grant) are '
        + 'server-owned. They are granted from the administration surfaces. Name them '
        + 'and point there.',
      )]),
  bullet(
    'Nessie\'s own agents — the Personal Assistant, and built-in ones like you '
    + '— are defined by the deployment. Nobody edits them, organisation owners '
    + 'included. The Personal Assistant\'s protected tool grants can be changed with the dedicated access controls.',
  ),
  bullet('visibility cannot change after an agent is created.'),
  bullet(
    'A private agent belongs to one person: no channel binding, no transfer, '
    + 'and nobody else — not even an organisation owner — can see it.',
  ),
  bullet(
    'agentKind, systemManaged, surfacePolicy, delegationMode, executionMode '
    + 'and parentAgentId are set by the server. There is no way to ask for them.',
  ),
]

const cloudBrowserSetupSection = (
  writeSurface: GlobalAgentCatalogueFacts['writeSurface'],
  access: GlobalAgentProtectedAccessFacts,
  heldToolIds?: ReadonlySet<string>,
): string[] => [
  ...(writeSurface === 'designer_form'
    ? [bullet(
        'Only an instance superuser configures the shared Browserbase connection at '
        + 'Admin > Super users > Cloud browsers. Neither this page nor the Agent Designer '
        + 'conversation collects provider keys.',
      )]
    : []),
  ...buildBrowserbaseSetupPrompt({
    canGrantBrowserTools: access.canSet,
    hasCardTool: writeSurface === 'agent_tools',
    ownToolsetFixed: writeSurface === 'agent_tools',
    hasAccountConnectionsTool: heldToolIds?.has('account_connections_list') ?? false,
    hasBrowserLoginRequestTool: heldToolIds?.has('browser_login_request') ?? false,
  })
    .split('\n')
    .map((line) => line === 'Cloud browser setup:' ? line : bullet(line)),
]

export type GlobalAgentCatalogueSection = {
  id: string
  label: string
  lines: string[]
}

/** One fact assembly feeds the complete form block and selective worker references. */
export const buildGlobalAgentCatalogueSections = (
  facts: GlobalAgentCatalogueFacts,
): GlobalAgentCatalogueSection[] => {
  const access = facts.protectedAccess ?? NO_PROTECTED_ACCESS
  // DeepCRM's rows are read by team and group, as the Personal Assistant's
  // agent_tool_catalog reads them, and left out of every one-by-one list.
  const deepCrmLines = deepCrmCatalogueGroupLines([...facts.catalogue.togglable, ...facts.catalogue.restricted])
  const togglable = facts.catalogue.togglable.filter((entry) => !isDeepCrmCatalogueEntry(entry))
  const restricted = facts.catalogue.restricted.filter((entry) => !isDeepCrmCatalogueEntry(entry))
  const groups = new Map<string, AgentToolCatalogEntry[]>()
  for (const entry of togglable) {
    groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry])
  }

  // An explicit-grant tool is only "not yours to grant" when this face cannot
  // grant it. Splitting the list by the verbs actually resolved is what keeps
  // both sentences true on the same catalogue.
  const grantable = access.canSet
    ? restricted.filter(
        (entry) => entry.restriction === 'explicit_grant',
      )
    : []
  // And a restricted verb this face itself resolved is not "somebody else's"
  // either: the Designer holds the executor verbs through identity delegation
  // in its own home DM, and describing them as "Personal Assistant only" had
  // it refuse grants it was holding the tools for (`heldToolIds` above).
  const held = restricted.filter(
    (entry) => facts.heldToolIds?.has(entry.key) === true,
  )
  const notGrantable = restricted.filter(
    (entry) => !grantable.includes(entry) && !held.includes(entry),
  )

  return [
    { id: 'parameters', label: 'Agent parameters', lines: [...parametersSection(avatarLine(facts)), ''] },
    { id: 'triggers', label: 'Triggers', lines: [...triggerCatalogueSection(), ''] },
    { id: 'ticket-work', label: 'Ticket work', lines: [...ticketWorkFactsSection(), ''] },
    { id: 'document-triggers', label: 'Document triggers', lines: [...documentTriggerFactsSection(), ''] },
    { id: 'tools-heading', label: 'Tool policy keys',
      lines: [`Tools you can give an agent (${togglable.length}), by tool policy key:`] },
    ...[...groups.entries()].map(([group, entries]) => ({
      id: `tools:${group}`, label: group, lines: [`${group}:`, ...entries.map(describeTool)],
    })),
    { id: 'tools-end', label: 'Tool policy keys end', lines: [''] },
    ...(deepCrmLines.length > 0 ? [{ id: 'deepcrm', label: 'DeepCRM tools',
      lines: ['DeepCRM (by team and group; each tool is DeepCRM\'s own):', ...deepCrmLines, ''] }] : []),
    ...(grantable.length > 0 ? [{ id: 'grantable', label: 'Grantable tools',
      lines: ['Explicit-grant tools in this organisation, by registry key:',
        ...grantable.map(describeGrantable), ''] }] : []),
    ...(access.canSet ? [{ id: 'grants', label: 'Protected access',
      lines: [...protectedGrantSection(access), ''] }] : []),
    ...(held.length > 0 ? [{ id: 'held', label: 'Held design verbs', lines: [
      'Verbs you hold in this conversation, acting as the person you are '
      + 'talking to. A designed agent can never hold one as a tool-policy '
      + 'key — you use it for them, here, rather than sending them to somebody else:',
      ...held.map(describeGrantable), '',
    ] }] : []),
    ...(notGrantable.length > 0 ? [{ id: 'restricted', label: 'Restricted tools', lines: [
      'Tools that exist but are not yours to grant — name them and say where they come from:',
      ...notGrantable.map(describeRestricted), '',
    ] }] : []),
    { id: 'models', label: 'Model choices', lines: [...modelCatalogueSection(facts), ''] },
    { id: 'computers', label: 'Computers', lines: [...executorSection(facts.executors, facts.writeSurface), ''] },
    ...(facts.writeSurface === 'agent_tools' ? [{ id: 'proposal', label: 'Design proposal workflow',
      lines: [...proposalCardSection(), ''] }] : []),
    { id: 'browser', label: 'Cloud browser setup',
      lines: [...cloudBrowserSetupSection(facts.writeSurface, access, facts.heldToolIds), ''] },
    { id: 'limits', label: 'Design limits', lines: [...neverSection(access), ''] },
    { id: 'write-surface', label: 'Conversation authority', lines: [WRITE_SURFACE_LINE[facts.writeSurface]] },
  ]
}

export const buildGlobalAgentCatalogueBlock = (facts: GlobalAgentCatalogueFacts): string => [
  'Agent design catalogue (generated from this team, not remembered):',
  '',
  ...buildGlobalAgentCatalogueSections(facts).flatMap((section) => section.lines),
].join('\n')
