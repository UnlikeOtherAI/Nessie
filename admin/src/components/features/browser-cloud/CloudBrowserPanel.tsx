import { useTranslation } from 'react-i18next'
import { useCloudBrowserAvailability } from '../../../facades/browser-cloud/hooks'
import { SETTING_KEYS, settingFor, useScopedSettings, type SettingScope } from '../../../facades/settings/hooks'
import { Section } from '../../shared/PageBody'
import { BrowserHomepageField } from './BrowserHomepageField'

/** One level of the browser's settings; `label` names it where a panel shows more than one. */
export type CloudBrowserLevel = { label?: string; scope: SettingScope; teamId?: string | null }

type CloudBrowserPanelProps = {
  /**
   * The levels whose home page this panel holds, widest first: one on a
   * person's or an account's own page, the organisation's and the working
   * team's together on Company connections.
   */
  levels: readonly CloudBrowserLevel[]
}

const HomepageLevel = ({ label, scope, teamId = null }: CloudBrowserLevel) => {
  const settings = useScopedSettings(scope, [SETTING_KEYS.browserHomepage], teamId)
  return (
    <BrowserHomepageField
      {...(label ? { label } : {})}
      scope={scope}
      setting={settingFor(settings.data, SETTING_KEYS.browserHomepage)}
      teamId={teamId}
    />
  )
}

/** Personal and team browser preferences never accept provider credentials. */
export const CloudBrowserPanel = ({ levels }: CloudBrowserPanelProps) => {
  const { t, i18n } = useTranslation('browserCloud')
  const availability = useCloudBrowserAvailability()
  return (
    <Section className="min-w-0" title={t('cloud.browserSection')}>
      <section className="admin-card p-4" id="cloud-browsers">
        <h2 className="font-semibold text-[color:var(--tx)]">{t('platform.title')}</h2>
        <p className="mt-1 text-sm text-[color:var(--tx2)]">
          {t(availability.isLoading ? 'cloud.loading' : availability.isError ? 'cloud.accountsLoadFailed'
            : availability.data?.available ? 'platform.available'
              : `availability.${availability.data?.reason ?? 'billing_unavailable'}`)}
        </p>
        <p className="mt-2 text-sm text-[color:var(--tx2)]">{t('platform.memberHelp')}</p>
        {availability.data?.tariff ? <p className="mt-2 text-sm text-[color:var(--tx2)]">
          {t('platform.price', { price: new Intl.NumberFormat(i18n.resolvedLanguage ?? 'en-GB', {
            style: 'currency', currency: 'USD', minimumFractionDigits: 4, maximumFractionDigits: 6,
          }).format(Number(availability.data.tariff.pricePerMinute)) })}{' '}
          {t('platform.perMinute')}
        </p> : null}
        {levels.map((level) => (
          <HomepageLevel key={`${level.scope}:${level.teamId ?? ''}`} {...level} />
        ))}
      </section>
    </Section>
  )
}
