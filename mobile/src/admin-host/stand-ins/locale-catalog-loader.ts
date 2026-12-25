/**
 * The words of the hosted screens, from the app's own bundle. It answers for
 * admin/src/i18n/locale-catalog-loader.ts, whose web form fetches one file for a language.
 *
 * Metro reads the arguments of `require.context` from the source, so every call repeats them. The largest
 * namespaces that no Admin screen names are left out, and so is sign-in-headlines.jsonc, which only the web
 * sign-in page shows. scripts/check-admin-bundle.mjs fails when one is named.
 */
type Context = { keys(): string[]; (id: string): unknown }

const CATALOGS: Record<string, () => Context> = {
  cs: () => require.context(
    '../../../../admin/src/i18n/locales/cs', false,
    /^\.\/(?!payroll|commsNews|finance(?:Help|Native|Payroll)).+\.json$/),
  de: () => require.context(
    '../../../../admin/src/i18n/locales/de', false,
    /^\.\/(?!payroll|commsNews|finance(?:Help|Native|Payroll)).+\.json$/),
  'en-GB': () => require.context(
    '../../../../admin/src/i18n/locales/en-GB', false,
    /^\.\/(?!payroll|commsNews|finance(?:Help|Native|Payroll)).+\.json$/),
  'en-US': () => require.context(
    '../../../../admin/src/i18n/locales/en-US', false,
    /^\.\/(?!payroll|commsNews|finance(?:Help|Native|Payroll)).+\.json$/),
  es: () => require.context(
    '../../../../admin/src/i18n/locales/es', false,
    /^\.\/(?!payroll|commsNews|finance(?:Help|Native|Payroll)).+\.json$/),
  fr: () => require.context(
    '../../../../admin/src/i18n/locales/fr', false,
    /^\.\/(?!payroll|commsNews|finance(?:Help|Native|Payroll)).+\.json$/),
  it: () => require.context(
    '../../../../admin/src/i18n/locales/it', false,
    /^\.\/(?!payroll|commsNews|finance(?:Help|Native|Payroll)).+\.json$/),
}

/** Null sends the caller to `loadNodeLocaleCatalog`, which needs no address. */
export const resolveLocaleCatalogUrl = (): null => null

export const loadNodeLocaleCatalog = async (language: string): Promise<Record<string, unknown>> => {
  const catalog = CATALOGS[language]?.()
  if (!catalog) throw new Error(`No Admin words for ${language}`)
  return Object.fromEntries(catalog.keys().map(id => [id.slice('./'.length, -'.json'.length), catalog(id)]))
}
