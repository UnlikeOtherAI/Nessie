import { useTranslation } from 'react-i18next'
import { INLINE_ATTACHMENT_PATH } from '@nessie/schemas'
import { useAuthedBlobFromPath } from '../../hooks/useAuthedBlob'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'

export type AuthedImageStatus = 'loading' | 'ready' | 'missing' | 'error'

/** True for the one inline-image form: `/api/attachments/<uuid>`. */
export const isInlineAttachmentSrc = (src: string | null | undefined): src is string =>
  typeof src === 'string' && INLINE_ATTACHMENT_PATH.test(src)

/** Preserve the inline image's missing/error presentation over the shared read. */
export const useAuthedImage = (
  path: string | null,
  token: string | null,
): { status: AuthedImageStatus; url: string | null } => {
  const { status, url } = useAuthedBlobFromPath(path, token)
  return { status: status === 'idle' ? 'error' : status, url }
}
type AuthedAttachmentImageProps = {
  alt?: string
  className?: string
  /** `/api/attachments/<id>` — the inline-image form. */
  src: string
}

/**
 * An inline image stored as a ticket attachment. The `<img>` only ever gets
 * the `blob:` URL: the API path needs a bearer token a bare `src` cannot send,
 * and putting it there would also leak the path into the page for no gain.
 */
export const AuthedAttachmentImage = ({ alt, className, src }: AuthedAttachmentImageProps) => {
  const token = useOptionalAuthSession()?.token ?? null
  const { t } = useTranslation('common')
  const { status, url } = useAuthedImage(isInlineAttachmentSrc(src) ? src : null, token)
  if (status === 'ready' && url) {
    return (
      <img
        alt={alt ?? ''}
        className={['admin-attachment-image', className].filter(Boolean).join(' ')}
        data-attachment-src={src}
        loading="lazy"
        src={url}
      />
    )
  }
  if (status === 'loading') {
    // A span, not `SkeletonBlock`'s div: a Markdown image sits inside a `<p>`,
    // where a block element is invalid. The box is the skeleton's own token.
    return (
      <span
        aria-label={alt || t('attachmentImage.loading')}
        className="admin-attachment-image-loading"
        data-attachment-src={src}
        role="img"
      />
    )
  }
  return (
    <span
      className="admin-attachment-image-missing"
      data-attachment-src={src}
      data-testid="attachment-image-missing"
    >
      <span aria-hidden="true">🖼</span>
      <span className="min-w-0 truncate">
        {status === 'missing'
          ? t('attachmentImage.removed')
          : t('attachmentImage.loadFailed', { name: alt?.trim() || t('attachmentImage.image') })}
      </span>
    </span>
  )
}
