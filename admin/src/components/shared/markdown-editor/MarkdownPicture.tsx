import { formatEmailPictureSource, parseEmailPictureSource } from '@nessie/schemas'
import { Icon } from '../../primitives/icons'
import { AuthedAttachmentImage } from '../AuthedAttachmentImage'

/** The same picture and play overlay in an email being written or read. */
export const MarkdownPicture = ({ alt, selected, src }: { alt?: string; selected?: boolean; src: string }) => {
  const picture = parseEmailPictureSource(src)
  if (!picture) return null
  return (
    <span className={`relative my-1 inline-flex max-w-full rounded-md align-middle
      ${selected ? 'outline-2 outline-offset-2 outline-[color:var(--accent)]' : ''}`}>
      <AuthedAttachmentImage alt={alt} src={formatEmailPictureSource({ ...picture, variant: 'plain' })} />
      {picture.variant === 'play' ? (
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center"
          data-testid="markdown-picture-play">
          <span className="grid size-10 place-items-center rounded-full bg-[var(--scrim-strong)] text-[var(--on-accent)]">
            <Icon filled name="play" size="lg" />
          </span>
        </span>
      ) : null}
    </span>
  )
}
