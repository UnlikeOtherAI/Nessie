import { createContext, useContext, type ReactNode } from 'react'
import {
  NEWSLETTER_EMAIL_METRICS as M,
  newsletterCardColor,
  newsletterFontStack,
  newsletterFooterColor,
  type NewsletterEmailStyle,
} from '@nessie/schemas'

import { canvasCss } from './canvas-css'
import { EmailStyleProvider, type CanvasContext } from './canvas-place'
import { useNewsletterSurface } from './newsletter-surfaces'

/** What the canvas knows beyond the document; set by the builder around Puck. */
export type BuilderCanvas = CanvasContext & {
  /** Whether the email has no block yet, and what the canvas says then. */
  empty: boolean
  emptyHint: string
  footer: { because: string; unsubscribe: string; unsubscribeAll: string }
  postalAddress: string
}

const CanvasContextValue = createContext<BuilderCanvas | null>(null)
export const BuilderCanvasProvider = CanvasContextValue.Provider

export const useCanvas = (): BuilderCanvas => {
  const value = useContext(CanvasContextValue)
  if (!value) throw new Error('The email canvas is drawn inside the builder.')
  return value
}

/** The stylesheet is the same for every email: worked out once. */
const STYLESHEET = canvasCss()

/** The page and the card, in the email's own fonts and colours, and the footer every email carries. */
export const EmailPage = ({ children, style }: { children: ReactNode; style: NewsletterEmailStyle }) => {
  const canvas = useCanvas()
  const surface = useNewsletterSurface(null)
  const footerColor = newsletterFooterColor(style)
  return (
    <div ref={surface} style={{
      background: style.backgroundColor,
      color: style.textColor,
      fontFamily: newsletterFontStack(style.fontFamily),
      minHeight: '100vh',
      padding: `${M.pagePadding}px 12px`,
    }}>
      {/* The admin CSP permits local fonts only. The selected family uses its
          installed face or the shared category fallback; outbound email keeps
          its own web-font stylesheet contract. */}
      <style>{STYLESHEET}</style>
      {/* The card's padding is its rows' own (`canvasCss`), so a band can reach its edges. */}
      <div className="nl-card" style={{
        background: newsletterCardColor(style), borderRadius: M.cardRadius, margin: '0 auto', maxWidth: M.width,
      }}>
        {canvas.empty ? <p className="nl-empty">{canvas.emptyHint}</p> : null}
        <EmailStyleProvider value={style}>{children}</EmailStyleProvider>
      </div>
      <div style={{
        color: footerColor, fontSize: M.footer.fontSize, lineHeight: M.footer.lineHeight, margin: '0 auto',
        maxWidth: M.width, padding: `${M.pagePadding}px 16px 0 16px`, textAlign: 'center',
      }}>
        <div>{canvas.footer.because}</div>
        <div>
          <span style={{ textDecoration: 'underline' }}>{canvas.footer.unsubscribe}</span>
          {'  ·  '}
          <span style={{ textDecoration: 'underline' }}>{canvas.footer.unsubscribeAll}</span>
        </div>
        {canvas.postalAddress.trim()
          ? <div style={{ whiteSpace: 'pre-line' }}>{canvas.postalAddress.trim()}</div> : null}
      </div>
    </div>
  )
}
