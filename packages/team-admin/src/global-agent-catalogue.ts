import {
  AgentEffortSchema,
  AgentRunLimitsSchema,
  AgentVisibilitySchema,
} from '@nessie/schemas'
import { buildBrowserbaseSetupPrompt } from '@nessie/runtime'
import type { GlobalAgentExecutorFacts } from '@nessie/executor-manage'

import {
  executorSection,
  type GlobalAgentCatalogueWriteSurface,
} from './global-agent-executor-catalogue.js'
import {
  modelCatalogueSection,
  modelPairParameterLine,
  type GlobalAgentModelCatalogueFacts,
} from './global-agent-model-catalogue.js'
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
} & ({
  inventory: 'deferred'
} | {
  inventory?: 'inline'
  catalogue: AgentToolCatalog
  executors: GlobalAgentExecutorFacts[] | null
})

const bullet = (line: string): string => `- ${line}`

const describeTool = (entry: AgentToolCatalogEntry): string =>
  bullet(
    `${entry.key} (${entry.label}) — ${entry.summary} `
    + `[${entry.allowMode ? 'off by default; set true' : 'on by default; set false to remove'}`
    + `${entry.projectChannelOnly ? '; works only in the project channels it is bound to' : ''}`
    + `${entry.requiresTodos ? '; needs todosEnabled' : ''}]`,
  )

const RESTRICTION_LABEL: Record<AgentToolRestriction, string> = {
  built_in_specialist_only: 'reserved for Nessie\'s built-in specialists',
  explicit_grant: 'owner approval required (the agent page\'s Access tab or an app access surface)',
  personal_assistant_only: 'Personal Assistant only',
  turned_off: 'switched off for this organisation (an owner turns it back on in the tool registry)',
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
 * `requireOwnerMember`, the registry-id argument, DeepWater's all-or-nothing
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
        + 'revokes one of them — browser tools and connector tools included.',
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
        + 'only to an agent meant to do setup.',
      )]
    : []),
  bullet(
    'These act as the person asking, so they are refused unless that person is '
    + 'an organisation owner. If the tool refuses, say what it said. Do not '
    + 'send an owner to the agent page\'s Access tab for work you can do here.',
  ),
  bullet(
    'Executor logical tools are the exception: they are managed from the '
    + 'Executors access controls, not by these verbs.',
  ),
]

const avatarLine = (facts: GlobalAgentCatalogueFacts): string => {
  const drawing = facts.writeSurface === 'agent_tools'
    ? 'a portrait is generated automatically at creation, and '
      + 'agent_avatar_generate draws a replacement in a style they name.'
    : 'a portrait is generated automatically at creation; it can be replaced '
      + 'with a generated or uploaded one afterwards.'
  if (facts.avatarStyle === undefined) return bullet(`avatar — ${drawing}`)
  // The style itself is NOT written here. This block is assembled into a
  // system prompt, which is instruction position, and a style is free text a
  // person types — an organisation-level one reaching every member's run. The
  // words travel where they are data: the image prompt's user message, and
  // the tool result that says what was drawn.
  return bullet(
    `avatar — ${drawing} `
    + (facts.avatarStyle
      ? 'This person has already chosen the look their portraits are drawn '
        + 'in and it is applied automatically, so pass a style only when they '
        + 'ask for a different one.'
      : 'This person has never chosen a style, so portraits use the default '
        + 'look until they say what they like — the style they state is '
        + 'remembered for every portrait after it.'),
  )
}

const parametersSection = (avatarLineText: string): string[] => [
  'Agent parameters, exactly as the product stores them:',
  bullet('name, role — free text; role is a short label like "researcher".'),
  bullet(
    'systemPrompt — the agent\'s standing instructions. This is the craft: '
    + 'write what it does, how it decides, what it must not do.',
  ),
  bullet(
    `visibility — ${AgentVisibilitySchema.options.join(' | ')}. Set at creation `
    + 'and IMMUTABLE afterwards. A private agent belongs to its owner alone: it '
    + 'lives in an owner-only home conversation, cannot be bound to any channel, '
    + 'and cannot be transferred.',
  ),
  bullet(modelPairParameterLine()),
  bullet(
    `effort — ${AgentEffortSchema.options.join(' | ')}. It maps to the `
    + 'provider\'s reasoning effort ONLY; it is not a spend setting.',
  ),
  bullet(
    `runLimits — optional per-run caps (${Object.keys(AgentRunLimitsSchema.shape).join(', ')}) `
    + 'over the deployment backstop. Omit for the backstop.',
  ),
  bullet(
    'todosEnabled — organisation owners only. It authorises trigger-driven '
    + 'work, which is a wider blast radius than wording a prompt.',
  ),
  bullet(
    'toolPolicy — a sparse map of tool key to boolean. Built-in tools are ON '
    + 'unless the policy says false. A connector follows its install metadata: '
    + 'a person-scoped connection and a non-explicit shared connection are ON '
    + 'within scope unless denied; a protected shared connection needs a current '
    + 'descriptor grant. Project board tools are OFF unless policy says true. An agent that '
    + 'works a project\'s board needs every board tool it will use set true, '
    + 'and it reaches that board only from the project\'s channels it is bound '
    + 'to: on a person\'s turn there, or when a ticket_changed trigger wakes it '
    + 'for a ticket\'s work.',
  ),
  avatarLineText,
  bullet(
    'bindings — which channels an agent works in, one channel at a time. '
    + 'An agent needs none to exist: with none it lives nowhere yet, and people '
    + 'add it to a channel later. '
    + 'There is no project-wide or team-wide binding: a project and a team are '
    + 'where a channel lives, so "put it in the Sales project" is a set of '
    + 'channel bindings, and a channel added to that project afterwards will '
    + 'not have the agent in it. A binding is refused across teams once the '
    + 'agent has one. Organisation owners only, and only channels they belong '
    + 'to; system conversations and private agents are refused.',
  ),
  bullet(
    'direct messages — not a binding anybody arranges. Anyone who can reach a '
    + 'team-visible agent gets their own private conversation with it on '
    + 'demand, and a private agent has exactly one, its owner\'s.',
  ),
  // Triggers are their own section below, generated from the typed config
  // union, which holds exactly the released types: an enum value no create
  // surface accepts yet is not a trigger the Designer can offer.
  bullet('triggers — what starts the agent\'s work; each type and its settings are under Triggers below.'),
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
        + 'server-owned. They are granted from the owner surfaces. Name them '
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
        'This page cannot post a masked credential form. If Browserbase setup '
        + 'is needed, explain it here and use Continue in chat to collect the key '
        + 'through the Agent Designer conversation.',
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

const WRITE_SURFACE_LINE: Record<
  GlobalAgentCatalogueFacts['writeSurface'],
  string
> = {
  agent_tools:
    'You can create and change agents yourself in this conversation. Use '
    + 'agent_read before agent_update so you change one field rather than '
    + 'overwrite an agent, and say what you created or changed and where it '
    + 'lives.',
  designer_form:
    'You are the Design Assistant on an agent\'s page or on New agent, so you change the agent by '
    + 'filling in the form in front of the person — that is what your tools do. '
    + 'The form is not saved until they save it, so never say an agent has been '
    + 'created or changed; say what you have set up for them to save.',
  // This is the shared-channel case: a global agent bound into an ordinary
  // room has the catalogue but not the identity-delegated write verbs, which
  // stay gated on its own home DM. It advises here and says where the work
  // actually happens.
  read_only:
    'You cannot create or change agents in this conversation — you are in a '
    + 'shared channel, and building an agent happens in your own private chat '
    + 'with the person, where you act with their authority. Work the design out '
    + 'with them here, then tell them to continue in that chat (or with New agent '
    + 'under Admin, Agents) to have it built; never imply you did work you did not do.',
}

export const buildGlobalAgentCatalogueBlock = (
  facts: GlobalAgentCatalogueFacts,
): string => {
  const access = facts.protectedAccess ?? NO_PROTECTED_ACCESS
  if (facts.inventory === 'deferred') {
    return [
      'Agent design reference:',
      ...parametersSection(avatarLine(facts)),
      ...triggerCatalogueSection(),
      ...ticketWorkFactsSection(),
      ...documentTriggerFactsSection(),
      'Discover only what this design needs: agent_tool_catalog(query) returns available policy keys and restrictions; '
        + 'tool_catalog opens capability guides and loads exact operations for your current run. Inspect protected access before changing it. '
        + 'Use account_connections_list for saved accounts and plans, executor_list/inspect for computers, '
        + 'and tool_catalog for the relevant capability guide. Inventory is not preloaded; an absent list is not an empty one.',
      ...modelCatalogueSection(facts),
      ...proposalCardSection(),
      ...neverSection(access),
      WRITE_SURFACE_LINE[facts.writeSurface],
    ].join('\n')
  }
  const groups = new Map<string, AgentToolCatalogEntry[]>()
  for (const entry of facts.catalogue.togglable) {
    groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry])
  }

  const toolLines = [...groups.entries()].flatMap(([group, entries]) => [
    `${group}:`,
    ...entries.map(describeTool),
  ])

  // An explicit-grant tool is only "not yours to grant" when this face cannot
  // grant it. Splitting the list by the verbs actually resolved is what keeps
  // both sentences true on the same catalogue.
  const grantable = access.canSet
    ? facts.catalogue.restricted.filter(
        (entry) => entry.restriction === 'explicit_grant',
      )
    : []
  // And a restricted verb this face itself resolved is not "somebody else's"
  // either: the Designer holds the executor verbs through identity delegation
  // in its own home DM, and describing them as "Personal Assistant only" had
  // it refuse grants it was holding the tools for (`heldToolIds` above).
  const held = facts.catalogue.restricted.filter(
    (entry) => facts.heldToolIds?.has(entry.key) === true,
  )
  const notGrantable = facts.catalogue.restricted.filter(
    (entry) => !grantable.includes(entry) && !held.includes(entry),
  )

  return [
    'Agent design catalogue (generated from this team, not remembered):',
    '',
    ...parametersSection(avatarLine(facts)),
    '',
    ...triggerCatalogueSection(),
    '',
    ...ticketWorkFactsSection(),
    '',
    ...documentTriggerFactsSection(),
    '',
    `Tools you can give an agent (${facts.catalogue.togglable.length}), by tool `
    + 'policy key:',
    ...toolLines,
    '',
    ...(grantable.length > 0
      ? [
          'Explicit-grant tools in this organisation, by registry key:',
          ...grantable.map(describeGrantable),
          '',
        ]
      : []),
    ...(access.canSet ? [...protectedGrantSection(access), ''] : []),
    ...(held.length > 0
      ? [
          'Verbs you hold in this conversation, acting as the person you are '
          + 'talking to. A designed agent can never hold one as a tool-policy '
          + 'key — you use it for them, here, rather than sending them to '
          + 'somebody else:',
          ...held.map(describeGrantable),
          '',
        ]
      : []),
    ...(notGrantable.length > 0
      ? [
          'Tools that exist but are not yours to grant — name them and say '
          + 'where they come from:',
          ...notGrantable.map(describeRestricted),
          '',
        ]
      : []),
    ...modelCatalogueSection(facts),
    '',
    ...executorSection(facts.executors, facts.writeSurface),
    '',
    ...(facts.writeSurface === 'agent_tools' ? [...proposalCardSection(), ''] : []),
    ...cloudBrowserSetupSection(facts.writeSurface, access, facts.heldToolIds),
    '',
    ...neverSection(access),
    '',
    WRITE_SURFACE_LINE[facts.writeSurface],
  ].join('\n')
}
