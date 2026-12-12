import { useCallback } from 'react'
import {
  EMAIL_MEDIA_LIMITS,
  EMAIL_PICTURE_MIMES,
  EmailLinkPreviewRequestSchema,
  EmailLinkPreviewSchema,
  EmailMediaCheckRequestSchema,
  EmailMediaCheckSchema,
  type EmailLinkPreviewRequest,
} from '@nessie/schemas'
import { readTeamContentContext, runInTeamContent } from '../../lib/team-content-context'
import { uploadAttachment } from '../../lib/uploads'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation } from '../shared/api-hooks'

export const isEmailPictureMime = (mime: string | null | undefined): boolean =>
  EMAIL_PICTURE_MIMES.some((type) => type === mime)

export const useEmailPictureUpload = () => {
  const { token } = useAuthSession()
  return (file: File) => {
    if (!isEmailPictureMime(file.type) || file.size > EMAIL_MEDIA_LIMITS.pictureSourceBytes) {
      return Promise.reject(new Error('Invalid email picture'))
    }
    return uploadAttachment(file, token)
  }
}

export const useEmailLinkPreview = () =>
  useApiMutation({
    mutationFn: async (api, request: EmailLinkPreviewRequest) =>
      EmailLinkPreviewSchema.parse(await api.post('/api/v1/comms/email-media/link-preview', EmailLinkPreviewRequestSchema.parse(request))),
  })

export const useCheckEmailMedia = () => {
  const api = useApiClient()
  return useCallback((body: string, signal: AbortSignal) => {
    const team = readTeamContentContext()
    return runInTeamContent(team, () =>
      api.post(
        '/api/v1/comms/email-media/check',
        EmailMediaCheckRequestSchema.parse({ body }),
        undefined,
        EmailMediaCheckSchema,
        { signal: AbortSignal.any([signal, team.signal]) },
      ),
    )
  }, [api])
}
