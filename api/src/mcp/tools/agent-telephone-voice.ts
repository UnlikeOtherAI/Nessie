import type { AuthorizedActionContext } from '@nessie/schemas'
import { AgentTelephoneVoiceError, TelephoneVoiceAgentId, TelephoneVoiceChoice,
  TelephoneVoiceInput,
} from '../../services/voice/telephony/agent-telephone-voice.js'
import { AGENTS_UNAVAILABLE } from '../agents-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { admitMcpAgentActor } from './agents.js'

type Voice = NonNullable<McpToolContext['telephoneVoice']>

const withVoice = async <T>(context: McpToolContext, scope: 'agents_read' | 'agents_write',
  work: (voice: Voice, actor: AuthorizedActionContext) => Promise<T>) => {
  requireScope(context.scopes, scope)
  if (!context.telephoneVoice) return AGENTS_UNAVAILABLE
  const admitted = await admitMcpAgentActor(context)
  if ('code' in admitted) return admitted
  try {
    return await work(context.telephoneVoice, admitted.actor)
  } catch (error) {
    if (error instanceof AgentTelephoneVoiceError) return { code: error.code, error: error.message }
    throw error
  }
}

const agentId = TelephoneVoiceAgentId.describe('An agent ID from nessie_agent_list.')

export const agentTelephoneVoiceTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_agent_telephone_models_list', title: 'List telephone models and voices', effect: 'read', openWorld: true,
    description: 'List the telephone models and voices available through Ledger for this team.',
    inputSchema: {},
    run: (context) => withVoice(context, 'agents_read', (voice, actor) => voice.models(actor)),
  },
  {
    name: 'nessie_agent_telephone_voice_get', title: 'Read an agent’s telephone voice', effect: 'read',
    description: 'Read the telephone voice settings for an agent this account can see.',
    inputSchema: { agentId },
    run: (context, input) => withVoice(context, 'agents_read', (voice, actor) => voice.get(actor, agentId.parse(input.agentId))),
  },
  {
    name: 'nessie_agent_telephone_voice_set', title: 'Set an agent’s telephone voice', effect: 'write', openWorld: true,
    description: 'Choose a model and voice from nessie_agent_telephone_models_list for an agent this account can edit. To disable the choice, set enabled to false and pass null for provider, model and voice.',
    inputSchema: { agentId, ...TelephoneVoiceChoice.shape },
    run: (context, input) => withVoice(context, 'agents_write', async (voice, actor) => {
      const { agentId: id, ...choice } = input
      const parsed = TelephoneVoiceInput.safeParse(choice)
      if (!parsed.success) return { code: 'INVALID_INPUT', error: 'Choose a provider, model and voice to enable telephone voice.' }
      return voice.set(actor, agentId.parse(id), parsed.data)
    }),
  },
]
