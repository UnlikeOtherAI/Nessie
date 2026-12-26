export const LEGAL_TENANT_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
// `downloads` is a real host: the public bucket of installers and their
// manifest (docs/releasing.md → "Public downloads"). Its own DNS record sits
// in front of the tenant wildcard, so it can never be an organisation's address.
const PRODUCT_RESERVED_LABELS: ReadonlySet<string> = new Set([
  'admin', 'api', 'app', 'assets', 'auth', 'cdn', 'docs', 'downloads', 'family', 'internal',
  'mail', 'mailout', 'static', 'status', 'vault', 'www',
])
type ParsedHost =
  | { kind: 'organisation'; orgSlug: string }
  | { kind: 'team'; orgSlug: string; teamSlug: string }

/** Exact one/two-label tenant parsing, excluding the product's own hosts. */
export const parseTenantHost = (host: string, baseDomain: string | undefined): ParsedHost | null => {
  if (!baseDomain) return null
  const normalized = host.trim().toLowerCase().replace(/\.+$/, '').split(':')[0] ?? ''
  const base = baseDomain.trim().toLowerCase()
  if (!normalized.endsWith(`.${base}`)) return null
  const labels = normalized.slice(0, -(base.length + 1)).split('.')
  if (labels.length === 1) {
    const [orgSlug] = labels
    if (!orgSlug || !LEGAL_TENANT_LABEL.test(orgSlug) || PRODUCT_RESERVED_LABELS.has(orgSlug)) return null
    return { kind: 'organisation', orgSlug }
  }
  if (labels.length === 2) {
    const [teamSlug, orgSlug] = labels
    if (
      !teamSlug || !orgSlug
      || !LEGAL_TENANT_LABEL.test(teamSlug)
      || !LEGAL_TENANT_LABEL.test(orgSlug)
      || PRODUCT_RESERVED_LABELS.has(orgSlug)
    ) return null
    return { kind: 'team', orgSlug, teamSlug }
  }
  return null
}
