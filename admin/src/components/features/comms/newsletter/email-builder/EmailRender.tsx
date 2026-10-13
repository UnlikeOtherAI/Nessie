import { useEffect, type CSSProperties, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { IdentityTile } from '../../../../primitives/IdentityTile'
import { identityInitials } from '../../../../../lib/identity-shape'
import { fontStack, googleFontHref } from '../email-fonts'
import type { EmailBlock, EmailStyle, Slot } from '../email-blocks'
import type { Picture } from '../newsletter-mock-data'
import { TEAM } from '../newsletter-mock-data'
import { useNewsletterState } from '../newsletter-store'

/**
 * The email as a recipient sees it, drawn from the document. The canvas and
 * every preview draw blocks through the same `BlockContent`, so what a person
 * edits is what goes out; the canvas only adds its handles around each one.
 */

export const EMAIL_WIDTH = 600
export const PHONE_WIDTH = 360

/** Loads a Google font once for the canvas and previews; readers whose mail app takes web fonts get the same. */
export const useGoogleFont = (family: string): void => {
  useEffect(() => {
    if (!family || typeof document === 'undefined') return
    const id = `nessie-font-${family.replaceAll(' ', '-')}`
    if (document.getElementById(id)) return
    const link = document.createElement('link')
    link.id = id
    link.rel = 'stylesheet'
    link.href = googleFontHref(family)
    document.head.appendChild(link)
  }, [family])
}

const ALIGN: Record<'center' | 'left' | 'right', CSSProperties['textAlign']> = { center: 'center', left: 'left', right: 'right' }

/** A picture from the folder, or the empty frame that asks for one. */
export const PictureFrame = ({ alt, height = 220, picture }: {
  alt: string
  height?: number
  picture: Picture | null
}) => {
  const { t } = useTranslation('commsNewsletter')
  if (!picture) {
    return (
      <div
        className="flex items-center justify-center rounded border border-dashed border-[color:var(--border-strong)] text-sm text-[color:var(--tx3)]"
        style={{ height }}
      >
        {t('builder.noPicture')}
      </div>
    )
  }
  return (
    <div
      aria-label={alt || picture.name}
      className="flex items-end rounded p-2 text-xs text-white"
      role="img"
      style={{ background: `linear-gradient(135deg, hsl(${picture.hue} 55% 62%), hsl(${(picture.hue + 40) % 360} 60% 42%))`, height }}
    >
      <span className="rounded bg-black/30 px-1.5 py-0.5">{picture.name}</span>
    </div>
  )
}

/** The side of a Two columns block, or the email itself: the canvas hands in its own, with drop zones. */
export type SlotRenderer = (slot: Slot, blocks: EmailBlock[]) => ReactNode

type BlockContentProps = { block: EmailBlock; renderSlot: SlotRenderer; style: EmailStyle }

export const BlockContent = ({ block, renderSlot, style }: BlockContentProps) => {
  const { pictures } = useNewsletterState()
  const LOGO = { lg: 80, md: 56, sm: 40 }
  const SPACER = { lg: 48, md: 32, sm: 16 }
  switch (block.type) {
    case 'logo':
      return (
        <div style={{ display: 'flex', justifyContent: block.align === 'center' ? 'center' : block.align === 'right' ? 'flex-end' : 'flex-start' }}>
          <IdentityTile background="var(--overlay)" color="var(--tx)" fallback={{ kind: 'initials', text: identityInitials(TEAM.name, 'T') }}
            imageUrl={null} label={TEAM.name} size={LOGO[block.size]} />
        </div>
      )
    case 'heading':
      return block.level === 1
        ? <h1 style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.2, margin: 0, textAlign: ALIGN[block.align] }}>
            {block.text}
          </h1>
        : <h2 style={{ fontSize: 20, fontWeight: 600, lineHeight: 1.3, margin: 0, textAlign: ALIGN[block.align] }}>
            {block.text}
          </h2>
    case 'text':
      return <p style={{ fontSize: 16, lineHeight: 1.55, margin: 0, textAlign: ALIGN[block.align], whiteSpace: 'pre-wrap' }}>{block.text}</p>
    case 'image':
      return (
        <div style={{ display: 'flex', justifyContent: block.align === 'center' ? 'center' : block.align === 'right' ? 'flex-end' : 'flex-start' }}>
          <div style={{ width: block.width === 'half' ? '50%' : '100%' }}>
            <PictureFrame alt={block.alt}
              picture={pictures.find((picture) => picture.id === block.pictureId) ?? null} />
          </div>
        </div>
      )
    case 'button':
      return (
        <div style={{ textAlign: ALIGN[block.align] }}>
          <span style={{
            background: style.accentColor, borderRadius: 6, color: '#ffffff', display: 'inline-block', fontSize: 15, fontWeight: 600,
            padding: '12px 22px',
          }}>
            {block.label}
          </span>
        </div>
      )
    case 'columns':
      return (
        <div style={{ display: 'grid', gap: 20, gridTemplateColumns: '1fr 1fr' }}>
          {renderSlot({ container: 'column', id: block.id, side: 'left' }, block.left)}
          {renderSlot({ container: 'column', id: block.id, side: 'right' }, block.right)}
        </div>
      )
    case 'divider':
      return <hr style={{ border: 0, borderTop: '1px solid rgba(0,0,0,0.15)', margin: 0 }} />
    case 'spacer':
      return <div style={{ height: SPACER[block.height] }} />
  }
}

/** The fixed footer every email carries: why they got it, the two ways out, and the postal address. */
export const EmailFooter = ({ listName, style }: { listName: string; style: EmailStyle }) => {
  const { t } = useTranslation('commsNewsletter')
  const { settings } = useNewsletterState()
  return (
    <div style={{ color: style.textColor, fontSize: 12, lineHeight: 1.6, opacity: 0.7, paddingTop: 24, textAlign: 'center' }}>
      <div>{t('builder.footer.because', { list: listName, team: TEAM.name })}</div>
      <div>
        <span style={{ textDecoration: 'underline' }}>{t('builder.footer.unsubscribe')}</span>
        {' · '}
        <span style={{ textDecoration: 'underline' }}>{t('builder.footer.stopAll', { team: TEAM.name })}</span>
      </div>
      <div>{settings.postalAddress}</div>
    </div>
  )
}

/** The page and the white card, in the email's own font and colours. */
export const EmailFrame = ({ children, style, width }: { children: ReactNode; style: EmailStyle; width: number }) => {
  useGoogleFont(style.fontFamily)
  return (
    <div style={{
      background: style.backgroundColor,
      color: style.textColor,
      fontFamily: fontStack(style.fontFamily),
      padding: 24,
      width,
    }}>
      <div style={{
        background: '#ffffff', borderRadius: 8, margin: '0 auto', maxWidth: 560, padding: width < 480 ? 16 : 32,
      }}>
        {children}
      </div>
    </div>
  )
}

/** Plain rendering, block after block, as every preview draws it. */
export const plainSlot = (style: EmailStyle): SlotRenderer => {
  const render: SlotRenderer = (_slot, blocks) => (
    <div style={{ display: 'grid', gap: 16 }}>
      {blocks.map((block) => <BlockContent block={block} key={block.id} renderSlot={render} style={style} />)}
    </div>
  )
  return render
}

export const EmailRender = ({ blocks, listName, style, width = EMAIL_WIDTH }: {
  blocks: EmailBlock[]
  listName: string
  style: EmailStyle
  width?: number
}) => (
  <EmailFrame style={style} width={width}>
    {plainSlot(style)({ container: 'root' }, blocks)}
    <EmailFooter listName={listName} style={style} />
  </EmailFrame>
)
