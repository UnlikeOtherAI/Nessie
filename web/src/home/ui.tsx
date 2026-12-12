import type { IconDefinition } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { LocalLink } from '../i18n/paths'

type ButtonProps = { href: string; ghost?: boolean; light?: boolean; icon?: IconDefinition; children: string }

/** A link drawn as a button; a path on this site opens in the reader's language. */
export function Button({ href, ghost = false, light = false, icon, children }: ButtonProps) {
  const classes = ['n-btn', ghost && 'n-btn-ghost', light && 'n-btn-light'].filter(Boolean).join(' ')
  return (
    <LocalLink className={classes} to={href}>
      {icon && <FontAwesomeIcon aria-hidden="true" className="n-btn-icon" icon={icon} />}
      {children}
    </LocalLink>
  )
}

// Fired by the footer's "Cookie preferences" link; the cookie bar listens.
export const openCookieEvent = 'nessie:open-cookie-preferences'
