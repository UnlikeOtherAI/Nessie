import type { ToolSchemaDescriptor } from '@nessie/runtime'
import type { ExecutorCodingAgentName, ExecutorCodingSessionsFacts } from '@nessie/schemas'
import { CODING_SESSION_TOOL_NAMES, codingChoiceGuidance, codingChoiceProperties, codingSessionDescriptors,
  structuredCodingAgents, TERMINAL_SESSION_TOOL_NAMES, type CodingSessionToolName } from './coding-session-tools.js'
import { TICKET_ROLE_GUIDANCE } from './ticket-coding-model-guidance.js'
import type { TicketWorkCodingScope } from './ticket-work-coding-scope.js'

export const SESSION_TOOLS: ReadonlySet<string> = new Set([
  CODING_SESSION_TOOL_NAMES.answer, CODING_SESSION_TOOL_NAMES.close,
    CODING_SESSION_TOOL_NAMES.interrupt, CODING_SESSION_TOOL_NAMES.review,
  CODING_SESSION_TOOL_NAMES.send, CODING_SESSION_TOOL_NAMES.wait,
])

const LEAVE_ID_OUT = 'Leave sessionId out for this ticket\'s implementing session, or set role "reviewer" for its '
  + 'review session.'

const TICKET_DESCRIPTIONS: Partial<Record<CodingSessionToolName, string>> = {
  coding_session_list: 'List what this ticket may use on this computer — its coding agents, the models and efforts '
    + 'each takes, and its folders — and this ticket\'s own coding sessions with their roles.',
  coding_session_review: 'Read what one of this ticket\'s sessions changed and its pull request, from git on the '
    + 'machine. Run it to record the pull request link on the ticket. ' + LEAVE_ID_OUT,
  coding_session_send: 'Give a coding session new information or a correction, then end your turn. Send the review '
    + 'session\'s real findings to the implementing session. ' + LEAVE_ID_OUT,
  coding_session_wait: 'Read what a session said at the end of its last turn. It returns within a minute. Do not use '
    + 'it to watch work in progress. ' + LEAVE_ID_OUT,
}

const DELIVERY_DESCRIPTIONS: Partial<Record<CodingSessionToolName, string>> = {
  ...TICKET_DESCRIPTIONS,
  coding_session_review: 'Read what one of this ticket\'s sessions changed and its pull request, from git on the '
    + 'machine. Read the connected GitHub PR. Set delivery to hold when a person asks you to wait. ' + LEAVE_ID_OUT,
  coding_session_wait: 'Read what a session said at the end of its last turn. It returns within a minute. Do not use '
    + 'it to watch work in progress. For a native GitHub ticket, move it to Review yourself with ticket_move. '
    + 'Read the ticket instructions, findings and any holds. With role reviewer, use delivery authorize_merge only '
    + 'when you decide the reviewed head may merge. After GitHub confirms the merge, use delivery done when ready. ' + LEAVE_ID_OUT,
}

const ROLE_PROPERTY = {
  description: 'Which of this ticket\'s sessions when sessionId is left out: implementer (the default) or reviewer.',
  enum: ['implementer', 'reviewer'],
  type: 'string',
}

const startDescription = (
  facts: ExecutorCodingSessionsFacts, agents: readonly ExecutorCodingAgentName[], roots: readonly string[],
  live: boolean, delivery: boolean,
): string => [
  'Start a coding agent for this ticket.',
  TICKET_ROLE_GUIDANCE,
  ...(live ? ['Call coding_session_list before selecting a model and effort for either role. '
    + 'Use the provider evidence for the task, and record your reasoning in selectionReason.'] : [
    'This computer has not reported a provider catalog. The configured options have unknown availability.',
    codingChoiceGuidance(facts, agents),
  ]),
  'Put the goal, the ticket id and link, the acceptance criteria and the pull-request and merge rule in the task. '
    + 'Then post one short ticket comment and end your turn. Nessie wakes you here when its turn ends. It works in '
    + `one of these folders: ${roots.join(', ')}.`,
  delivery ? 'Include the ticket link in the PR. Leave the PR open with auto-merge off until you authorize '
    + 'the independently reviewed head.' : '',
  'Once its pull request is open, start an independent review session with role "reviewer" using the reviewer '
    + 'in your published instructions. Ask it to inspect the pull request adversarially, then send its concrete '
    + 'findings to the implementing session with coding_session_send. A ticket holds '
    + 'one implementing and one review session at a time.',
].filter(Boolean).join(' ')

/**
 * The seven, described for ticket work: each by its purpose, sessionId
 * optional with a role in its place, the start's title the ticket's; never a
 * terminal.
 */
export const ticketWorkCodingDescriptors = (
  facts: ExecutorCodingSessionsFacts,
  scope: Pick<TicketWorkCodingScope, 'allowedRootNames' | 'codingAgents' | 'modelCatalog'
    | 'reviewer' | 'deliveryRequired' | 'isolated'>,
): ToolSchemaDescriptor[] => {
  const delivery = Boolean(scope.reviewer || scope.deliveryRequired)
  const descriptions = delivery ? DELIVERY_DESCRIPTIONS : TICKET_DESCRIPTIONS
  const agents = structuredCodingAgents(facts).filter((agent) => scope.codingAgents.includes(agent))
  const roots = facts.rootNames.filter((root) => scope.allowedRootNames.includes(root))
  const live = scope.modelCatalog !== undefined
  const offered = codingSessionDescriptors(scope.isolated ? { ...facts, existingSessions: undefined } : facts)
    .filter((descriptor) => !TERMINAL_SESSION_TOOL_NAMES.has(descriptor.toolName)
      && !(scope.isolated && descriptor.toolName === CODING_SESSION_TOOL_NAMES.review))
  if (facts.ticketQuestions && agents.length) offered.push({
    toolName: CODING_SESSION_TOOL_NAMES.answer,
    description: 'Answer an ordinary engineering question from coding_session_wait on the same session and role. '
      + 'Use the two request IDs and every question ID from that result. Refer permissions, secrets, sign-in, '
      + 'board pickup and owner consent to the person. Read wait again for the provider receipt and subsequent result.',
    inputSchema: { type: 'object', additionalProperties: false,
      required: ['requestId', 'providerRequestId', 'answers'], properties: { sessionId: { type: 'string' },
        requestId: { type: 'string' }, providerRequestId: { type: 'string' }, answers: { type: 'array', minItems: 1,
          maxItems: 8, items: { type: 'object', additionalProperties: false, required: ['questionId', 'values'],
            properties: { questionId: { type: 'string' }, values: { type: 'array', minItems: 1, maxItems: 12,
              items: { type: 'string', minLength: 1, maxLength: 4000 } } } } } } },
  })
  return offered.map((descriptor) => {
    const schema = descriptor.inputSchema as { properties: Record<string, unknown>; required?: string[] }
    if (descriptor.toolName === CODING_SESSION_TOOL_NAMES.start) {
      const properties = Object.fromEntries(Object.entries(schema.properties)
        .filter(([key]) => key !== 'title' && key !== 'model' && key !== 'effort'))
      return {
        ...descriptor,
        description: scope.isolated
          ? 'Start the isolated Codex implementer at the assigned root. '
            + 'Select a reviewed model and effort from the assigned Computer configuration. '
            + 'Work on the checked-out ticket branch. Leave review and merge to the repository owner.'
          : startDescription(facts, agents, roots, live, delivery),
        inputSchema: {
          ...schema,
          properties: {
            ...properties, agent: { enum: agents, type: 'string' }, ...codingChoiceProperties(facts, agents, live),
            role: { ...ROLE_PROPERTY, description: 'implementer (the default) works the ticket; reviewer is the one '
              + 'independent review of its pull request.' },
            ...(scope.isolated ? { role: { enum: ['implementer'], type: 'string' },
              path: { enum: ['.'], type: 'string' } } : {}),
            root: { enum: roots, type: 'string' },
          },
        },
      }
    }
    if (descriptor.toolName === CODING_SESSION_TOOL_NAMES.list) {
      return { ...descriptor, description: descriptions.coding_session_list ?? descriptor.description }
    }
    if (!SESSION_TOOLS.has(descriptor.toolName)) return descriptor
    const properties = Object.fromEntries(Object.entries(schema.properties).filter(([key]) => key !== 'pullRequest'))
    return {
      ...descriptor,
      description: descriptions[descriptor.toolName as CodingSessionToolName] ?? descriptor.description,
      inputSchema: {
        ...schema,
        properties: { ...properties, role: ROLE_PROPERTY,
          ...(delivery && descriptor.toolName === CODING_SESSION_TOOL_NAMES.wait ? { delivery: { type: 'string',
            enum: ['authorize_merge', 'done'] } } : delivery && descriptor.toolName === CODING_SESSION_TOOL_NAMES.review
            ? { delivery: { type: 'string', enum: ['hold'] } } : {}),
        },
        required: (schema.required ?? []).filter((key) => key !== 'sessionId' && key !== 'pullRequest'),
      },
    }
  })
}
