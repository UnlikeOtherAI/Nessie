import type { NativeLocale } from '../../i18n/native'

/**
 * The web's own words for written help (`admin/src/facades/page-help`), from the app's bundle. Metro reads the
 * arguments of `require.context` from the source, so they are written out, and a file runs only when a page with
 * its help opens. `page-help.test.ts` holds the names to the help that needs them.
 */
const CATALOGS = [
  require.context('../../../../admin/src/i18n/locales', true,
    /^\.\/[\w-]+\/(?:agent(?:Page|Store)|aiModels|channels|computersHome|deepTest|emailTriggerReplies)\.json$/),
  require.context('../../../../admin/src/i18n/locales', true,
    /^\.\/[\w-]+\/(?:common|comms(?:Newsletter|Outreach)?|mailConnections|platformSkills)\.json$/),
  require.context('../../../../admin/src/i18n/locales', true,
    /^\.\/[\w-]+\/(?:finance(?:Help|Payroll)?|payroll(?:Import|Time))\.json$/),
  require.context('../../../../admin/src/i18n/locales', true,
    /^\.\/[\w-]+\/financeNative(?:Actions|Delivery|Documents|Issuer|Settlements|Summary)\.json$/),
  require.context('../../../../admin/src/i18n/locales', true,
    /^\.\/[\w-]+\/(?:settingsConnections|sms|tables|teamCalendar|websiteChat)\.json$/),
]

export const helpCatalog = (locale: NativeLocale) => (namespace: string): unknown => {
  const file = `./${locale}/${namespace}.json`
  const catalog = CATALOGS.find(known => known.keys().includes(file))
  if (!catalog) throw new Error(`The app carries no ${file}.`)
  return catalog(file)
}
