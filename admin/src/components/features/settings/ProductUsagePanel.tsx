import { useId, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProductUsage } from '../../../lib/product-usage'
import { useProductUsage } from '../../../providers/ProductUsageProvider'
import { Notice } from '../../primitives/Notice'
import { Switch } from '../../primitives/Switch'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'

const ProductUsageChoice = ({ usage }: { usage: ProductUsage }) => {
  const { t } = useTranslation('settings')
  const state = useSyncExternalStore(usage.subscribe, usage.getSnapshot)
  const descriptionId = useId()
  if (!state.available) return null
  return (
    <SettingsGroup title={t('productUsage.title')} description={t('productUsage.intro')}>
      <SettingsRow title={t('productUsage.choice')} description={
        <span id={descriptionId}>{t(state.enabled ? 'productUsage.on' : 'productUsage.off')}</span>
      }>
        <Switch checked={state.enabled} describedBy={descriptionId}
          label={t('productUsage.choice')} onChange={enabled => usage.setConsent(enabled)} />
      </SettingsRow>
      {state.saveError && <Notice role="alert" tone="danger">
        {t('productUsage.saveError')}{' '}
        <button className="underline" onClick={() => usage.setConsent(false)} type="button">
          {t('productUsage.saveOff')}
        </button>
      </Notice>}
      <SettingsRow title={t('productUsage.detailsTitle')} description={t('productUsage.details')}>{null}</SettingsRow>
      <SettingsRow title={t('productUsage.privacyTitle')} description={t('productUsage.privacy')}>{null}</SettingsRow>
      <SettingsRow title={t('productUsage.retentionTitle')} description={t('productUsage.retention')}>{null}</SettingsRow>
    </SettingsGroup>
  )
}

export const ProductUsagePanel = () => {
  const usage = useProductUsage()
  return usage ? <ProductUsageChoice usage={usage} /> : null
}
