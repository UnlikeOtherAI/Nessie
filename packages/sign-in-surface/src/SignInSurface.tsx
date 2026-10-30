import { faLock } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { CSSProperties, ReactNode } from 'react'

/**
 * The words both doorways share. The admin login and the public landing say
 * the same thing about the product because they are the same screen; a change
 * here is a change to both.
 */
export const SIGN_IN_COPY = {
  badge: 'Private beta · invite only',
  lede: 'Your team and its agents in the same channels, threads and DMs.',
  title: 'The European Slack alternative for an AI world',
} as const

export type SignInSurfaceProps = {
  /** The product mark, already sized: an `<img className="signin-wordmark-mark">`. */
  logo: ReactNode
  productName: string
  languageControl?: ReactNode
  badge?: ReactNode | null
  title?: ReactNode
  lede?: ReactNode
  signInLabel?: string
  /** The sign-in controls: buttons, errors, the local-development form. */
  children: ReactNode
  /** Everything after the controls — typically {@link AppDownloads}. */
  after?: ReactNode
  /** The right-hand panel on wide viewports — typically {@link SignInShowcase}. */
  showcase?: ReactNode
  /**
   * Let the document scroll past the hero: the page is at least the viewport
   * instead of exactly it, and the column stops scrolling inside the hero, so
   * a host with content after the doorway (the landing) reads as one page.
   * The admin, whose body never scrolls, leaves it off.
   */
  flow?: boolean
  /** Leave the leading brand-bar lane clear for desktop window controls. */
  reserveWindowControls?: boolean
  columnStyle?: CSSProperties
  className?: string
}

/** Shared doorway: brand and language above the primary sign-in action. */
export const SignInSurface = ({
  after,
  badge = SIGN_IN_COPY.badge,
  children,
  className,
  columnStyle,
  flow = false,
  lede = SIGN_IN_COPY.lede,
  logo,
  languageControl,
  productName,
  reserveWindowControls = false,
  showcase,
  signInLabel = 'Sign in',
  title = SIGN_IN_COPY.title,
}: SignInSurfaceProps) => (
  <main
    className={[
      'signin-page', flow && 'signin-page-flow',
      reserveWindowControls && 'signin-page-window-controls', className,
    ].filter(Boolean).join(' ')}
  >
    <div className="signin-topbar">
      <div className="signin-topbar-inner">
        <span className="signin-wordmark">
          {logo}
          <span>{productName}</span>
        </span>
        {languageControl}
      </div>
    </div>
    <div className={showcase ? 'signin-hero signin-hero-with-showcase' : 'signin-hero'}>
      <section aria-label={signInLabel} className="signin-auth">
        <div className="signin-auth-scroll">
          <div className="signin-column" style={columnStyle}>
            <h1 className="signin-title">{title}</h1>
            <p className="signin-lede">{lede}</p>
            <div className="signin-actions">{children}</div>
            {badge ? (
              <p className="signin-beta-note">
                <FontAwesomeIcon aria-hidden="true" icon={faLock} />
                {badge}
              </p>
            ) : null}
            {after}
          </div>
        </div>
      </section>
      {showcase ? <aside className="signin-showcase">{showcase}</aside> : null}
    </div>
  </main>
)
