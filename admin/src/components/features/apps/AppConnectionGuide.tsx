import { appText } from '../../../i18n/apps'
import { GuideLink } from '../../shared/GuideLink'

/** The same setup requirements at the app's doorway and in its connect flow. */
export const AppConnectionGuide = ({ appSlug }: { appSlug?: string | null }) => {
  if (appSlug !== 'odoo' && appSlug !== 'google-analytics') return null
  return (
    <div className="grid gap-2">
      <p className="text-sm text-[color:var(--tx2)]">
        {appText(`${appSlug === 'odoo' ? 'odoo' : 'googleAnalytics'}.setup`)}
      </p>
      <GuideLink href={`https://nessie.works/docs/mcp#${appSlug}`} />
    </div>
  )
}
