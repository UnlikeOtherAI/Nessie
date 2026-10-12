import { BUILTIN_TOOL_DEFINITIONS } from './builtin-tools.js'
import type { ToolCatalog } from './tool-catalog.js'

/** Core product vocabulary, shared by every task and conversation transport. */
export const NESSIE_CONCEPTS = [
  'Nessie basics: Teams isolate data. Projects group boards/tickets, channels and docs '
    + '(default meaning of “project” unless context says otherwise). Channels contain conversations/threads. '
    + 'Docs are knowledge in personal/team/project/agent spaces; files include attachments and permitted filesystem content.',
  'Clients = CRM (people/companies/deals in DeepCRM) + customer support/communication inboxes. '
    + 'Computers/machines = paired executors for permitted commands/local apps. '
    + 'Browsers interact with websites, locally or in the cloud; web search finds information.',
  'Apps = connected external services. Find usage/setup guides through tool_catalog when available; reuse connections. '
    + 'Without setup access, use Apps or the Personal Assistant. Installation, sign-in and agent grants are separate.',
  'Private agents belong to one owner; team agents are shared. Built-in specialists act for the requester. '
    + 'Agent ownership never determines conversation privacy or grants blanket access. Schedules/triggers start future work; promises do not.',
].join('\n')

/** Reserved before compaction for the glossary and bounded, name-free current facts. */
export const PRODUCT_AWARENESS_TOKEN_RESERVE = 640

export type ProductAgentIdentity = {
  agentKind?: 'personal_assistant' | 'shared'
  visibility?: 'private' | 'team'
  systemManaged?: boolean
}

export type ProductConversation = { type?: string; visibility?: string }
export type ProductAccessFacts = {
  agent?: ProductAgentIdentity
  conversation?: ProductConversation
  catalog: Pick<ToolCatalog, 'hasOperation'>
  crm?: boolean
  connectedApps?: boolean
  nativeApps?: boolean
  computers?: boolean
  localBrowser?: boolean
}

type Access = 'yes' | 'no' | 'partial'
const coverage = (available: number, total: number): Access =>
  available === 0 ? 'no' : available === total ? 'yes' : 'partial'

/** Availability is bounded by the admitted catalogue; target/action gates still decide dispatch. */
export const buildProductAccess = (input: ProductAccessFacts): string => {
  const has = (id: string) => input.catalog.hasOperation(id)
  const area = (category: string, extraIds: readonly string[] = []): Access => {
    const tools = BUILTIN_TOOL_DEFINITIONS.filter(tool => tool.category === category || extraIds.includes(tool.id))
    return coverage(tools.filter(tool => has(tool.id)).length, tools.length)
  }
  const identity = input.agent?.agentKind === 'personal_assistant' ? 'personal assistant (acts for requester)'
    : input.agent?.systemManaged ? 'built-in specialist (acts for requester)'
      : input.agent?.visibility === 'private' ? 'private (owner-only)'
        : input.agent ? 'team (shared agent)' : 'helper (inherits parent ownership)'
  const privacy = input.conversation?.type === 'dm' ? 'private DM'
    : input.conversation?.visibility === 'private' ? 'private room (members only)'
      : input.conversation?.visibility ? 'shared room' : 'inherits parent conversation privacy'
  const browsers = area('browser') === 'no' && input.localBrowser ? 'partial' : area('browser')
  const channels = area('channels', ['message_search', 'message_history', 'authored_message_search'])
  return `Current context: agent=${identity}; conversation=${privacy}. Access: projects=${area('projects')}; `
    + `channels=${channels === 'no' && has('conversation_history') ? 'partial' : channels}; `
    + `docs=${area('knowledge')}; files=${area('files')}; clients CRM=${input.crm ? 'partial' : 'no'}, `
    + `support=${area('clients')}; computers use=${input.computers ? 'partial' : 'no'}, manage=${area('executors')}; `
    + `browsers=${browsers}; apps use=${input.connectedApps || input.nativeApps ? 'partial' : 'no'}, `
    + `setup=${area('apps')}; schedules=${area('scheduling')}. `
    + 'yes=area operations available; partial=limited operations/resources; no=unavailable here. '
    + 'Selected-team, target/action, connection health and reply-privacy checks still apply.'
}

/** External chat has no Nessie tool bridge; upstream tools retain their own authority. */
export const buildExternalProductContext = (
  agent: ProductAgentIdentity,
  conversation: ProductConversation,
) => ({
  version: 1 as const,
  product: 'nessie' as const,
  concepts: NESSIE_CONCEPTS,
  access: 'Nessie access only (upstream product tools are separate). '
    + buildProductAccess({ agent, conversation, catalog: { hasOperation: () => false } }),
})
