import { useTranslation } from 'react-i18next'
import { Switch } from '../../primitives/Switch'

export const RollingStatusField = ({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) => {
  const { t } = useTranslation('triggers')
  return (
    <div className="flex items-start gap-3 md:col-span-2">
      <Switch
        checked={checked}
        label={t('summary.rolling')}
        onChange={onChange}
      />
      <div className="grid gap-0.5">
        <span className="text-sm text-[color:var(--tx)]">
          {t('summary.rolling')}
        </span>
        <span className="text-xs leading-4 text-[color:var(--tx3)]">
          {t('fields.rollingHelp')}
        </span>
      </div>
    </div>
  )
}
