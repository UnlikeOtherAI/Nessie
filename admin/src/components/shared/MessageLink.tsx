import type { MouseEvent, ReactNode } from 'react'
import { useHref, useInRouterContext } from 'react-router-dom'
import { useOpenRoute } from '../../navigation/useOpenRoute'

type MessageLinkProps = { children: ReactNode; className?: string; href?: string; title?: string }

/** A same-origin path an agent or the platform wrote, such as `/admin/agents/<id>?tab=settings`. */
export const isInAppPath = (href: string | undefined): href is string =>
  Boolean(href && href.startsWith('/') && !href.startsWith('//'))

/**
 * An in-app path opens through the navigation framework, so it lands under the
 * person's team path (the router's basename) in the same tab. A raw anchor sent
 * it to a new tab at the bare path, which no session there can open.
 */
const InAppMessageLink = ({ children, className, href, title }: MessageLinkProps & { href: string }) => {
  const openRoute = useOpenRoute()
  const resolved = useHref(href)
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    // A modified click keeps the browser's own new-tab behaviour, at the team path.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    void openRoute(href)
  }
  return <a className={className} href={resolved} onClick={onClick} title={title}>{children}</a>
}

/** Every other address leaves the app in a new tab. */
export const MessageLink = ({ children, className, href, title }: MessageLinkProps) => {
  const routed = useInRouterContext()
  if (routed && isInAppPath(href)) {
    return <InAppMessageLink className={className} href={href} title={title}>{children}</InAppMessageLink>
  }
  return <a className={className} href={href} rel="noreferrer noopener" target="_blank" title={title}>{children}</a>
}
