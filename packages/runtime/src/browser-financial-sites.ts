/** Organisation additions can only strengthen the code-owned blocked list. */
export const BROWSER_FINANCIAL_BLOCKED_SITES_KEY = 'browser.draftsOnlyBlockedSites'
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
export const readBrowserFinancialSites = (value: unknown): string[] => {
  if (value === null || value === undefined) return []
  if (!Array.isArray(value) || value.length > 200
    || value.some((site) => typeof site !== 'string' || site.length > 253 || !DOMAIN.test(site))) {
    throw new Error('Blocked browser sites must be at most 200 lower-case domain names.')
  }
  return [...new Set(value as string[])]
}
export const additiveBrowserFinancialSites = (
  scope: string, existing: unknown, requested: unknown,
): string[] => {
  if (scope !== 'organization') throw new Error('Blocked browser sites are organisation settings.')
  if (requested === null || requested === undefined) throw new Error('Blocked browser sites cannot be removed.')
  const sites = readBrowserFinancialSites(requested)
  if (readBrowserFinancialSites(existing).some((site) => !sites.includes(site))) {
    throw new Error('Blocked browser sites cannot be removed.')
  }
  return sites
}
