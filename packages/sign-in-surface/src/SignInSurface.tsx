import type { ReactNode } from 'react'

export type SignInSurfaceProps = {
  /** The product mark, already sized: an `<img className="signin-wordmark-mark">`. */
  logo: ReactNode
  /** Written beside the mark. Empty when the logo already carries the name. */
  productName: string
  /** The one line above the action. */
  title: ReactNode
  /** A second line, only where the screen has to explain itself (adding an account). */
  lede?: ReactNode
  signInLabel?: string
  /** The sign-in controls: the button, errors, the local-development form. */
  children: ReactNode
  /**
   * What this browser is already signed into — typically {@link SignedInTeamsList}
   * under a heading. Beside the doorway on a wide screen, under it on a narrow
   * one; without it the page is the doorway alone.
   */
  aside?: ReactNode
  /** The footer's few links, as `<a className="signin-footer-link">` or buttons of that class. */
  footerLinks?: ReactNode
  footerLabel?: string
  languageControl?: ReactNode
  /** Keep the leading top lane clear for desktop window controls. */
  reserveWindowControls?: boolean
  /** The host floats a round control in the bottom-right corner; keep the footer clear of it. */
  reserveCornerControl?: boolean
  className?: string
}

/**
 * The doorway: the product's mark, one line, the sign-in action, and nothing
 * that competes with it. A quiet footer carries the few links a person may
 * want before signing in.
 */
export const SignInSurface = ({
  aside,
  children,
  className,
  footerLabel,
  footerLinks,
  languageControl,
  lede,
  logo,
  productName,
  reserveCornerControl = false,
  reserveWindowControls = false,
  signInLabel = 'Sign in',
  title,
}: SignInSurfaceProps) => (
  <main
    className={[
      'signin-page', reserveWindowControls && 'signin-page-window-controls',
      reserveCornerControl && 'signin-page-corner-control', className,
    ].filter(Boolean).join(' ')}
  >
    <div className={aside ? 'signin-stage signin-stage-with-aside' : 'signin-stage'}>
      <section aria-label={signInLabel} className="signin-auth">
        <div className="signin-column">
          <span className="signin-wordmark">
            {logo}
            {productName ? <span>{productName}</span> : null}
          </span>
          <h1 className="signin-title">{title}</h1>
          {lede ? <p className="signin-lede">{lede}</p> : null}
          <div className="signin-actions">{children}</div>
        </div>
      </section>
      {aside ? <aside className="signin-aside">{aside}</aside> : null}
    </div>
    {footerLinks || languageControl ? (
      <footer className="signin-footer">
        {footerLinks ? <nav aria-label={footerLabel} className="signin-footer-links">{footerLinks}</nav> : null}
        {languageControl}
      </footer>
    ) : null}
  </main>
)
