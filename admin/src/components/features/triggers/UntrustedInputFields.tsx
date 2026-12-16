import { useTranslation } from 'react-i18next'
import { Notice } from '../../primitives/Notice'
import { fieldLabelClass } from './trigger-config'
import { getDefaultWebhookState, type WebhookFormState } from './webhook-trigger-form'
import type { SentryWebhookFieldProps } from './SentryWebhookFields'

type Props = Pick<SentryWebhookFieldProps, 'form' | 'setForm'> & { locked: boolean }

export const UntrustedInputFields = ({ form, setForm, locked }: Props) => {
  const { t } = useTranslation('triggers')
  const intake = form.webhook?.intake ?? { categories: '' }
  const patch = (change: Partial<NonNullable<WebhookFormState['intake']>>) => setForm(current => ({
    ...current, webhook: { ...(current.webhook ?? getDefaultWebhookState()), intake: { ...intake, ...change } },
  }))
  const crm = intake.crm
  return <fieldset className="grid gap-3" disabled={locked}>
    <Notice tone="info">{t('intake.scope')}</Notice>
    <label className="grid gap-1.5">
      <span className={fieldLabelClass}>{t('intake.categories')}</span>
      <input className="admin-input" value={intake.categories} maxLength={400} required
        onChange={event => patch({ categories: event.target.value })} />
    </label>
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={Boolean(crm)} onChange={event => patch({
        crm: event.target.checked ? { objectType: '', titleField: '', categoryField: '' } : undefined,
      })} />
      {t('intake.create')}
    </label>
    {crm ? <>
      <p className="text-xs text-[color:var(--tx2)]">{t('intake.automation')}</p>
      {(['objectType', 'titleField', 'categoryField'] as const).map(key => <label className="grid gap-1.5" key={key}>
        <span className={fieldLabelClass}>{t('intake.' + key)}</span>
        <input className="admin-input admin-input-mono" value={crm[key]} required maxLength={63}
          onChange={event => patch({ crm: { ...crm, [key]: event.target.value } })} />
      </label>)}
    </> : null}
  </fieldset>
}
