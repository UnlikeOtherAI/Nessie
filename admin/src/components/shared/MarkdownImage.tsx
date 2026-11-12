import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { AuthedAttachmentImage, isInlineAttachmentSrc } from './AuthedAttachmentImage'

type MarkdownImageProps = ComponentProps<'img'> & {
  /** Only known human-authored content may opt in; opening an editor is not consent. */
  allowRemoteImages?: boolean
  resolveAttachmentImages?: boolean
}

/** The reader and editor share both image admission and its visible placeholder. */
export const MarkdownImage = ({
  allowRemoteImages = false,
  resolveAttachmentImages = true,
  ...props
}: MarkdownImageProps) => {
  const { t } = useTranslation('channels')
  if (resolveAttachmentImages && isInlineAttachmentSrc(props.src)) {
    return <AuthedAttachmentImage alt={props.alt} src={props.src} />
  }
  if (allowRemoteImages) return <img {...props} />
  return (
    <span
      className={[
        'my-1 inline-flex max-w-full items-center gap-1.5 rounded border border-dashed',
        'border-[color:var(--sep)] px-2 py-1 text-xs text-[color:var(--tx3)]',
      ].join(' ')}
      data-testid="blocked-remote-image"
    >
      <span aria-hidden="true">🖼</span>
      <span className="min-w-0 truncate">
        {props.alt?.trim() || t('child.markdown.image')} {t('child.markdown.notLoaded')}
      </span>
    </span>
  )
}
