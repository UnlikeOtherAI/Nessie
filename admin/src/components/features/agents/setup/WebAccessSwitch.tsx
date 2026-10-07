import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { Switch } from '../../../primitives/Switch'
import type { WebAccessState } from './web-access'

type WebAccessSwitchProps = {
  disabled?: boolean
  onChange: (enabled: boolean) => void
  /** A line under the switch: "Saved", a refusal, or where the mixed state is settled. */
  status?: { text: string; tone: 'danger' | 'muted' } | null
  value: WebAccessState
}

/**
 * "Does it need the web?" as one switch. On, the agent may search and read
 * public pages; off, it works from what it is given and what it can reach in
 * Nessie. Which tools that means is `web-access.ts`'s decision, not this
 * control's.
 */
export const WebAccessSwitch = ({ disabled = false, onChange, status = null, value }: WebAccessSwitchProps) => {
  const { t } = useTranslation('agentSetup')
  const helpId = useId()
  return (
    <div className="grid gap-1.5" data-testid="agent-web-access" id="agent-web-access">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-[color:var(--tx)]">{t('web.label')}</p>
          <p className="mt-0.5 text-xs leading-5 text-[color:var(--tx3)]" id={helpId}>
            {t(value === false ? 'web.offHelp' : 'web.onHelp')}
          </p>
        </div>
        <Switch
          checked={value}
          describedBy={helpId}
          disabled={disabled}
          label={t('web.label')}
          onChange={onChange}
        />
      </div>
      {status ? (
        <p
          className={[
            'text-xs leading-5',
            status.tone === 'danger' ? 'text-[color:var(--danger-text)]' : 'text-[color:var(--tx3)]',
          ].join(' ')}
          role={status.tone === 'danger' ? 'alert' : 'status'}
        >
          {status.text}
        </p>
      ) : null}
    </div>
  )
}
