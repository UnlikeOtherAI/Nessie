import type { InterfaceApp } from '@nessie/schemas'

/**
 * The app served from an interface's own address (the family address, where
 * the website is the root and the app is `/app`).
 *
 * The document's manifest is the work app's, which opens at `/` and claims
 * the whole origin. On the family address that would install the website,
 * so the family app names a manifest of its own, scoped to its folder
 * (`public/family.webmanifest`). The service worker needs nothing here: it is
 * already registered for the router's basename (`lib/web-push.ts`).
 */
export const interfaceManifestPath = (app: InterfaceApp): string => `/${app.interface}.webmanifest`

/** The tab and home-screen icons of an interface that has its own; the document's are the work app's. */
const INTERFACE_ICONS: Partial<Record<InterfaceApp['interface'], { icon: string; touchIcon: string }>> = {
  family: { icon: '/family/logo/favicon-48.png', touchIcon: '/family/logo/apple-touch-icon-180.png' },
}

export const applyInterfaceManifest = (app: InterfaceApp): void => {
  document.querySelector('link[rel="manifest"]')?.setAttribute('href', interfaceManifestPath(app))
  const icons = INTERFACE_ICONS[app.interface]
  if (!icons) return
  // The document names two icons (a .ico and an .svg); the browser prefers
  // the vector one, so both must change.
  document.querySelectorAll('link[rel="icon"]').forEach((link) => {
    link.setAttribute('href', icons.icon)
    link.setAttribute('type', 'image/png')
    link.setAttribute('sizes', '48x48')
  })
  document.querySelector('link[rel="apple-touch-icon"]')?.setAttribute('href', icons.touchIcon)
}
