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

export const applyInterfaceManifest = (app: InterfaceApp): void => {
  document.querySelector('link[rel="manifest"]')?.setAttribute('href', interfaceManifestPath(app))
}
