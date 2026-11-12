import { useQuery, useQueryClient } from '@tanstack/react-query'
import { TelephoneProfileSchema, TelephoneProfileReadSchema, TelephoneProfileChallengeSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { assertCurrentTeamContent, runInAdmittedTeamContent } from '../../lib/team-content-context'
import { voiceKeys } from './keys'

const path = '/api/voice/telephone/profile'
export class CodeSendAfterSaveError extends Error {}

/** Commands stay in the selected admission; only form input and presentation belong to the page. */
export const useTelephoneProfile = (enabled: boolean) => {
  const api = useApiClient()
  const cache = useQueryClient()
  const content = useTeamContentContext()
  const key = voiceKeys.telephoneProfile(content.generation)
  const query = useQuery({ enabled: enabled && content.key !== null, queryKey: key,
    queryFn: () => runInAdmittedTeamContent(content, () => api.get(path, TelephoneProfileReadSchema)), retry: false })
  const refresh = () => cache.invalidateQueries({ queryKey: key })
  const save = useMutation({ mutationFn: (number: string) => runInAdmittedTeamContent(content, async () => {
    await api.post(path, { number }, undefined, TelephoneProfileSchema)
    assertCurrentTeamContent(content)
    const current = await api.get(path, TelephoneProfileReadSchema)
    assertCurrentTeamContent(content)
    if (!current.canVerify) return null
    try { return await api.post(path + '/start', { number }, undefined, TelephoneProfileChallengeSchema) }
    catch { throw new CodeSendAfterSaveError() }
  }), onSettled: refresh })
  const send = useMutation({ mutationFn: (number: string) =>
    api.post(path + '/start', { number }, undefined, TelephoneProfileChallengeSchema), onSettled: refresh })
  const verify = useMutation({ mutationFn: (body: { challengeId: string; code: string }) =>
    api.post(path + '/verify', body, undefined, TelephoneProfileSchema), onSettled: refresh })
  const visibility = useMutation({ mutationFn: (shown: boolean) => api.post(path + '/visibility', {
    visibility: shown ? 'team' : 'private',
  }, undefined, TelephoneProfileSchema), onSettled: refresh })
  const remove = useMutation({ mutationFn: () => api.delete(path).then(result => TelephoneProfileSchema.parse(result)),
    onSettled: refresh })
  return { query, save, send, verify, visibility, remove }
}
