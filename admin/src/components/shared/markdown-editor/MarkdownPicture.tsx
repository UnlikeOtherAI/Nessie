import { formatEmailPictureSource, parseEmailPictureSource } from '@nessie/schemas'
import { PlayOverlay } from '../../primitives/PlayOverlay'
import { AuthedAttachmentImage } from '../AuthedAttachmentImage'
import { useMediaAnnotation } from './use-media-annotation'

/** The same picture and play overlay in an email being written or read. */
export const MarkdownPicture = ({ alt, href, selected, src }: {
  alt?: string; href?: string; selected?: boolean; src: string
}) => {
  const picture = parseEmailPictureSource(src)
  const { issue, help } = useMediaAnnotation({ attachmentId: picture?.attachmentId, href, title: alt })
  if (!picture) return null
  return (
    <span className="my-1 inline-flex max-w-full flex-col items-start gap-1 align-middle" data-media-error={!!issue}>
      <span className={`relative max-w-full rounded-md ${issue || selected
        ? `outline-2 outline-offset-2 ${issue ? 'outline-[color:var(--danger)]' : 'outline-[color:var(--accent)]'}` : ''}`}>
        <AuthedAttachmentImage alt={alt} src={formatEmailPictureSource({ ...picture, variant: 'plain' })} />
        {picture.variant === 'play' ? <PlayOverlay testId="markdown-picture-play" /> : null}
      </span>
      {issue || help ? <span className={`text-xs ${issue ? 'text-[color:var(--danger)]' : 'text-[color:var(--tx2)]'}`}>
        {issue ?? help}
      </span> : null}
    </span>
  )
}
