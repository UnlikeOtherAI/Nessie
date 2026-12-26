import { directResponse } from '@nessie/client-core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'
import { voiceKeys } from './keys'

const Transfer = z.object({ id: z.string(), to: z.string(), state: z.string(), status: z.string(),
  billingState: z.string(), deadline: z.string(), createdAt: z.string(),
  durationSeconds: z.number().int().nullable().optional(), consumedCredits: z.string().nullable().optional() })
const CallEnding = z.enum(['credits_exhausted', 'time_limit']).nullable().optional()
const Call = z.object({ id: z.string(), direction: z.string(), fromNumber: z.string(),
  toNumber: z.string(), status: z.string(), billingState: z.string(),
  dispatchState: z.string(), createdAt: z.string(), answeredAt: z.string().nullable(),
  endedAt: z.string().nullable(), agentId: z.string().nullable(), historyAvailable: z.boolean(),
  participantSubject: z.string().nullable(), durationSeconds: z.number().int().nullable(),
  consumedCredits: z.string().nullable(), endedFor: CallEnding,
  transfer: Transfer.nullable() })
const Calls = z.object({ calls: z.array(Call) })
const Usage = z.object({ month: z.string(), people: z.array(z.object({ subject: z.string().nullable(),
  calls: z.number().int(), connectedSeconds: z.number().int(), billedMinutes: z.number().int(),
  phoneCredits: z.string(), unsettledCalls: z.number().int() })) })
const Created = z.object({ id: z.string(), state: z.string() })
const Ended = z.object({ id: z.string(), status: z.string() })
const History = z.object({ id: z.string(), status: z.string(), startedAt: z.string().nullable(),
  endedAt: z.string().nullable(), endedFor: CallEnding, callerTranscriptAvailable: z.literal(false),
  transcriptKind: z.literal('assistant_generated_text'), playbackVerified: z.literal(false),
  truncated: z.boolean(), entries: z.array(z.object({ id: z.string(), text: z.string(),
    receivedAt: z.string(), role: z.literal('assistant'),
    source: z.literal('ledger_openai_audio_transcript') })), transfer: Transfer.nullable() })

// The call lifecycle returns records directly. Telephone profile reads still use the standard envelope.
const callsResponse = directResponse(Calls)
const usageResponse = directResponse(Usage)
const createdResponse = directResponse(Created)
const endedResponse = directResponse(Ended)
const historyResponse = directResponse(History)
const transferResponse = directResponse(Transfer)

export type TelephoneCall = z.infer<typeof Call>

/** The newest calls the person may see: the team's, or one number's when `numberId` names it. */
export const useTelephoneCalls = (enabled: boolean, numberId?: string) => {
  const client = useApiClient()
  const content = useTeamContentContext()
  return useQuery({ enabled: enabled && content.key !== null,
    queryKey: voiceKeys.telephoneCalls(content.generation, numberId),
    queryFn: () => runInAdmittedTeamContent(content, () => client.get('/api/v1/comms/voice/telephone/calls'
      + (numberId ? `?numberId=${encodeURIComponent(numberId)}` : ''), callsResponse)),
    refetchInterval: query => query.state.data?.calls.some(call =>
      !call.endedAt && !['completed', 'failed', 'busy', 'no-answer', 'canceled'].includes(call.status))
      ? 5_000 : false,
  })
}

export const useTelephoneUsage = (month: string, enabled: boolean) => {
  const client = useApiClient()
  const content = useTeamContentContext()
  return useQuery({ enabled: enabled && content.key !== null,
    queryKey: voiceKeys.telephoneUsage(content.generation, month),
    queryFn: () => runInAdmittedTeamContent(content,
      () => client.get('/api/v1/comms/voice/telephone/usage?month=' + encodeURIComponent(month),
        usageResponse)),
    refetchInterval: query => query.state.data?.people.some(person => person.unsettledCalls > 0)
      ? 10_000 : false,
  })
}

export const useStartTelephoneCall = () => {
  const client = useApiClient()
  const content = useTeamContentContext()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (body: { numberId: string; to: string; idempotencyKey: string }) =>
      client.post('/api/v1/comms/voice/telephone/calls', body, undefined, createdResponse),
    onSuccess: () => cache.invalidateQueries({ queryKey: voiceKeys.telephoneCalls(content.generation) }),
  })
}

export const useEndTelephoneCall = () => {
  const client = useApiClient()
  const content = useTeamContentContext()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (callId: string) => client.post(`/api/v1/comms/voice/telephone/calls/${callId}/end`,
      {}, undefined, endedResponse),
    onSuccess: () => cache.invalidateQueries({ queryKey: voiceKeys.telephoneCalls(content.generation) }),
  })
}

export const useTelephoneCallHistory = (callId: string | null) => {
  const client = useApiClient()
  const content = useTeamContentContext()
  return useQuery({ enabled: Boolean(callId && content.key),
    queryKey: voiceKeys.telephoneCallHistory(callId, content.generation),
    queryFn: () => runInAdmittedTeamContent(content,
      () => client.get(`/api/v1/comms/voice/telephone/calls/${encodeURIComponent(callId!)}/history`,
        historyResponse)),
  })
}

export const useTransferTelephoneCall = () => {
  const client = useApiClient()
  const content = useTeamContentContext()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (body: { callId: string; to: string; idempotencyKey: string }) => client.post(
      `/api/v1/comms/voice/telephone/calls/${encodeURIComponent(body.callId)}/transfer`,
      { to: body.to, idempotencyKey: body.idempotencyKey }, undefined, transferResponse),
    onSuccess: () => cache.invalidateQueries({ queryKey: voiceKeys.telephoneCalls(content.generation) }),
  })
}
