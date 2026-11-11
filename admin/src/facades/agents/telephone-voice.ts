import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'
import { agentKeys } from './keys'

const VoiceChoice = z.object({ enabled: z.boolean(), provider: z.string().nullable(),
  model: z.string().nullable(), voice: z.string().nullable() })
// OpenAI entries name one format and an output-token cap; xAI entries list
// formats and bill by the minute. The picker reads only what both share.
const VoiceModel = z.object({ provider: z.string(), model: z.string(),
  voices: z.array(z.object({ provider: z.string(), voice: z.string() })),
  transport: z.string(), protocolVersion: z.string() })
const Discovery = z.object({ protocolVersion: z.string(), models: z.array(VoiceModel),
  unavailable: z.array(z.object({ provider: z.string(), reason: z.string(),
    blockers: z.array(z.string()).optional() })) })

export type TelephoneVoiceChoice = z.infer<typeof VoiceChoice>

const choicePath = (agentId: string) =>
  `/api/agents/${encodeURIComponent(agentId)}/telephone-voice`

/** Both reads follow the selected team's admission generation. */
export const useTelephoneVoice = (agentId: string) => {
  const client = useApiClient()
  const content = useTeamContentContext()
  const enabled = content.key !== null
  const models = useQuery({ enabled,
    queryKey: agentKeys.telephoneVoiceModels(content.generation),
    queryFn: () => runInAdmittedTeamContent(content,
      () => client.get('/api/voice/telephone/models', Discovery)) })
  const choice = useQuery({ enabled,
    queryKey: agentKeys.telephoneVoiceChoice(agentId, content.generation),
    queryFn: () => runInAdmittedTeamContent(content,
      () => client.get(choicePath(agentId), VoiceChoice)) })
  return { models, choice }
}

export const useSetTelephoneVoice = (agentId: string) => {
  const client = useApiClient()
  const content = useTeamContentContext()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (choice: TelephoneVoiceChoice) =>
      client.put(choicePath(agentId), choice, undefined, VoiceChoice),
    onSuccess: () => cache.invalidateQueries({
      queryKey: agentKeys.telephoneVoiceChoice(agentId, content.generation),
    }),
  })
}
