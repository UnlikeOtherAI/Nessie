import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { TabBar } from '../../../primitives/TabBar'
import { EmailHtmlFrame } from '../newsletter/email/EmailHtmlFrame'

const WIDTHS = ['desktop', 'phone'] as const
type Width = (typeof WIDTHS)[number]

/** The form is laid out as a site would hold it: a 640 px column, or a phone's. */
const FRAME_WIDTH: Record<Width, number> = { desktop: 640, phone: 390 }

/**
 * A public form as a visitor will see it: its renderer's own HTML in a frame
 * that runs nothing, at a desktop's width or a phone's, scaled down to the
 * room the page gives it. Signup forms and contact forms both draw their
 * preview here, so the two look and behave the same.
 */
export const PublicFormPreview = ({ frameTitle, html, note, title }: {
  frameTitle: string
  /** A whole document from the form's renderer (`render…PreviewDocument`). */
  html: string
  note: string
  title: string
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [width, setWidth] = useState<Width>('desktop')
  const room = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(0)
  useEffect(() => {
    const element = room.current
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const measure = () => setAvailable(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const frameWidth = FRAME_WIDTH[width]
  const scale = available > 0 ? Math.min(1, available / frameWidth) : 1
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="admin-section-heading text-sm font-semibold">{title}</h2>
        <TabBar
          ariaLabel={t('preview.widthLabel')}
          items={WIDTHS.map((value) => ({ label: t(`preview.width.${value}`), value }))}
          onChange={setWidth}
          role="radiogroup"
          size="sm"
          value={width}
        />
      </div>
      <div className="overflow-hidden rounded-md border border-[color:var(--sep)]" ref={room}>
        <EmailHtmlFrame html={html} scale={scale} title={frameTitle} width={frameWidth} />
      </div>
      <p className="text-xs text-[color:var(--tx3)]">{note}</p>
    </div>
  )
}
