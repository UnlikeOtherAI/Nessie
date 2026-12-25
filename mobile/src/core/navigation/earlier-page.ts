import { PRODUCT_DOMAIN } from '../../lib/variant-identity'

/**
 * What the web page of an earlier build kept on the phone: a signed-in session,
 * the page's storage and the saved releases of the web app. Only the browser's
 * module may touch a web engine, so it does the work.
 */
export type EarlierPage = {
  /** iOS: the sites something is kept for, by name. */
  pageSites?(): Promise<string[]>
  removePageSites?(sites: string[]): Promise<void>
  /** Android: the page had folders of its own, which go whole. */
  removePageFolders?(): Promise<void>
}

type Mark = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> }

const DONE = 'nessie.native.earlier-page-removed.v1'

/**
 * Whether a site is one of Nessie's own: a server this app is set up for, or,
 * when that is the hosted product, any subdomain of it, as organisations have.
 * A server of somebody else's domain counts alone, never the domain around it.
 */
export const nessieSites = (servers: readonly string[]): ((name: string) => boolean) => {
  const hosts = servers.map(server => new URL(server).hostname)
  const within = `.${PRODUCT_DOMAIN}`
  const hosted = hosts.some(host => host.endsWith(within))
  return name => {
    // A cookie for a domain and its subdomains starts with a dot.
    const site = name.replace(/^\./, '').toLowerCase()
    return hosts.includes(site) || (hosted && (site === PRODUCT_DOMAIN || site.endsWith(within)))
  }
}

/** Runs until it has worked once on this install. A failure is thrown, and the next start tries again. */
export const removeEarlierPage = async (
  page: EarlierPage, mark: Mark, isNessie: (name: string) => boolean,
): Promise<void> => {
  if (await mark.getItem(DONE) !== null) return
  if (page.removePageFolders) {
    await page.removePageFolders()
  } else if (page.pageSites && page.removePageSites) {
    const sites = (await page.pageSites()).filter(isNessie)
    if (sites.length > 0) {
      await page.removePageSites(sites)
      // WebKit reports no failure, so what is left is counted.
      if ((await page.pageSites()).some(isNessie)) throw new Error('Some data of the earlier web page is still here.')
    }
  } else {
    return
  }
  await mark.setItem(DONE, 'yes')
}
