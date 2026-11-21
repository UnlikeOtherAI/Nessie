import { EMAIL_MEDIA_LIMITS, EMAIL_PICTURE_MIMES, EmailLinkPreviewRequestSchema, EmailLinkPreviewSchema,
  type EmailLinkPreviewRequest } from '@nessie/schemas'
import { uploadAttachment } from '../../lib/uploads'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'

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

export const useEmailLinkPreview = () => {
  const api = useApiClient()
  return useMutation({
    mutationFn: async (request: EmailLinkPreviewRequest) => EmailLinkPreviewSchema.parse(
      await api.post('/api/email-media/link-preview', EmailLinkPreviewRequestSchema.parse(request)),
    ),
  })
}
