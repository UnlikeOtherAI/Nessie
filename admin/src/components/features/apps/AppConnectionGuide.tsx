import { appText } from '../../../i18n/apps'
import { GuideLink } from '../../shared/GuideLink'

export const setupKeys: Readonly<Record<string, string>> = {
  'shopify-admin': 'shopifyAdmin.setup',
  odoo: 'odoo.setup', 'google-analytics': 'googleAnalytics.setup', 'stripe': 'stripeApi.setup',
}

/** The same setup requirements at the app's doorway and in its connect flow. */
export const AppConnectionGuide = ({ appSlug }: { appSlug?: string | null }) => {
  const key = appSlug && Object.hasOwn(setupKeys, appSlug) ? setupKeys[appSlug] : null
  if (!key) return null
  return (
    <div className="grid gap-2">
      <p className="text-sm text-[color:var(--tx2)]">
        {appText(key)}
      </p>
      <GuideLink href={`https://nessie.works/docs/mcp#${appSlug}`} />
    </div>
  )
}
