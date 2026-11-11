import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExecutorIMessageStatus } from '@nessie/schemas'

import { useExecutorIMessage, useExecutorIMessageSwitch } from '../../../../facades/executors/imessage'
import { Notice } from '../../../primitives/Notice'
import { Switch } from '../../../primitives/Switch'
import { Section } from '../../../shared/PageBody'
import { useComputerWords } from './computer-presentation'

type ComputerIMessagePanelProps = { executorId: string; name: string; now?: number }

/** The one line under the switch that says what holds now and, when something is missing, the remedy. */
const useStateLine = (status: ExecutorIMessageStatus, name: string, now: number): {
  text: string; tone: 'muted' | 'warning'
} => {
  const { t } = useTranslation('computerPage')
  const words = useComputerWords()
  if (!status.available && !status.enabled) {
    return { text: t(status.unavailableReason === 'shared' ? 'imessage.onlyYours' : 'imessage.notMac'), tone: 'muted' }
  }
  if (!status.inForce) return { text: t('imessage.suspendedShared'), tone: 'warning' }
  if (status.state === 'needs_full_disk_access') return { text: t('imessage.needsFullDiskAccess', { name }), tone: 'warning' }
  if (status.state === 'needs_automation') return { text: t('imessage.needsAutomation', { name }), tone: 'warning' }
  if (status.state === 'messages_not_signed_in') return { text: t('imessage.notSignedIn', { name }), tone: 'warning' }
  if (status.state !== 'ready') return { text: t('imessage.waiting', { name }), tone: 'muted' }
  if (!status.reachable) return { text: t('imessage.offline', { name }), tone: 'warning' }
  return {
    text: status.lastDeliveredAt
      ? t('imessage.workingLast', { ago: words.ago(status.lastDeliveredAt, now) })
      : t('imessage.workingNone'),
    tone: 'muted',
  }
}

type IMessageStateProps = { id: string; name: string; now: number; status: ExecutorIMessageStatus }

const IMessageState = ({ id, name, now, status }: IMessageStateProps) => {
  const line = useStateLine(status, name, now)
  return line.tone === 'warning'
    ? <div id={id}><Notice tone="warning">{line.text}</Notice></div>
    : <p className="text-sm text-[color:var(--tx2)]" id={id}>{line.text}</p>
}

/**
 * iMessage on the owner's own Mac (docs/standards/imessage.md): the switch,
 * what the Mac reports, and the remedy when macOS has not granted what it
 * needs. Rendered only for the computer's pairing owner on a Mac; nobody
 * else, and no other computer, sees it at all.
 */
export const ComputerIMessagePanel = ({ executorId, name, now = Date.now() }: ComputerIMessagePanelProps) => {
  const { t } = useTranslation('computerPage')
  const stateId = useId()
  const query = useExecutorIMessage(executorId, true)
  const change = useExecutorIMessageSwitch(executorId)
  const status = query.data
  if (!status) return null
  const checked = change.isPending && change.variables !== undefined ? change.variables : status.enabled
  return (
    <Section description={t('imessage.description', { name })} title={t('imessage.title')}>
      <div className="flex items-center justify-between gap-4" data-imessage-switch>
        <span className="text-sm font-medium text-[color:var(--tx)]">{t('imessage.switch', { name })}</span>
        <Switch
          checked={checked}
          describedBy={stateId}
          disabled={change.isPending || (!status.available && !status.enabled)}
          label={t('imessage.switch', { name })}
          onChange={(next) => change.mutate(next)}
        />
      </div>
      <IMessageState id={stateId} name={name} now={now} status={status} />
      {change.isError ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('imessage.saveFailed')}</p>
      ) : null}
      {status.enabled ? <p className="text-xs text-[color:var(--tx3)]">{t('imessage.sending')}</p> : null}
    </Section>
  )
}
