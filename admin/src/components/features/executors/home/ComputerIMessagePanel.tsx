import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExecutorIMessageStatus, ExecutorIMessageSwitchRequest } from '@nessie/schemas'

import { useExecutorIMessage, useExecutorIMessageSwitch } from '../../../../facades/executors/imessage'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Notice } from '../../../primitives/Notice'
import { Switch } from '../../../primitives/Switch'
import { Section } from '../../../shared/PageBody'
import { useComputerWords } from './computer-presentation'

type ComputerIMessagePanelProps = { executorId: string; name: string; now?: number }

type StateLine = { text: string; tone: 'muted' | 'warning' }

/**
 * The one line under the controls that says what holds now and, when something
 * is missing, the remedy. None while the switch is simply off on a Mac that can have it.
 */
const useStateLine = (status: ExecutorIMessageStatus | undefined, name: string, now: number): StateLine | null => {
  const { t } = useTranslation('computerPage')
  const words = useComputerWords()
  if (!status) return null
  if (!status.available && !status.enabled) {
    return { text: t(status.unavailableReason === 'shared' ? 'imessage.onlyYours' : 'imessage.notMac'), tone: 'muted' }
  }
  if (!status.enabled) return null
  if (!status.inForce) return { text: t('imessage.suspendedShared'), tone: 'warning' }
  if (status.state === 'needs_full_disk_access') return { text: t('imessage.needsFullDiskAccess', { name }), tone: 'warning' }
  if (status.state === 'needs_automation') return { text: t('imessage.needsAutomation', { name }), tone: 'warning' }
  if (status.state === 'messages_not_signed_in') return { text: t('imessage.notSignedIn', { name }), tone: 'warning' }
  if (status.state === 'sends_from_other_address' || status.sendsFrom) {
    return { text: t('imessage.sendsFromOther', { from: status.sendsFrom ?? '', chosen: status.address ?? '' }),
      tone: 'warning' }
  }
  if (status.state !== 'ready') return { text: t('imessage.waiting', { name }), tone: 'muted' }
  if (!status.reachable) return { text: t('imessage.offline', { name }), tone: 'warning' }
  return {
    text: status.lastDeliveredAt
      ? t('imessage.workingLast', { ago: words.ago(status.lastDeliveredAt, now) })
      : t('imessage.workingNone'),
    tone: 'muted',
  }
}

const IMessageState = ({ id, line }: { id: string; line: StateLine }) =>
  line.tone === 'warning'
    ? <div id={id}><Notice tone="warning">{line.text}</Notice></div>
    : <p className="text-sm text-[color:var(--tx2)]" id={id}>{line.text}</p>

const FIELD = 'grid min-w-0 gap-1 text-xs font-medium text-[color:var(--tx2)]'

/**
 * iMessage on the owner's own Mac (docs/standards/imessage.md): the switch,
 * the address that is the channel's identity, where messages go, what the
 * Mac reports and the remedy when something is missing. Rendered only for
 * the computer's pairing owner on a Mac; nobody else, and no other computer,
 * sees it at all. Each control saves when it changes.
 */
export const ComputerIMessagePanel = ({ executorId, name, now = Date.now() }: ComputerIMessagePanelProps) => {
  const { t } = useTranslation('computerPage')
  const stateId = useId()
  const navigate = useOpenRoute()
  const query = useExecutorIMessage(executorId, true)
  const change = useExecutorIMessageSwitch(executorId)
  const status = query.data
  const line = useStateLine(status, name, now)
  if (!status) return null
  const pending: ExecutorIMessageSwitchRequest = change.isPending && change.variables ? change.variables : {}
  const enabled = pending.enabled ?? status.enabled
  const address = pending.address ?? status.address ?? ''
  const mode = pending.mode ?? status.mode
  const save = (next: ExecutorIMessageSwitchRequest) => change.mutate(next)
  // Spelled as the Clients inbox spells its own path (`commsInboxPath`): a feature does not import another.
  const clientsPath = status.commsEndpointId
    ? `/comms/inbox?${new URLSearchParams({ view: 'all', endpoint: status.commsEndpointId }).toString()}` : null
  return (
    <Section description={t('imessage.description', { name })} title={t('imessage.title')}>
      <div className="flex items-center justify-between gap-4" data-imessage-switch>
        <span className="text-sm font-medium text-[color:var(--tx)]">{t('imessage.switch', { name })}</span>
        <Switch
          checked={enabled}
          describedBy={line ? stateId : undefined}
          disabled={change.isPending || (!status.available && !status.enabled)}
          label={t('imessage.switch', { name })}
          onChange={(next) => save({ enabled: next })}
        />
      </div>
      {status.enabled ? (
        <div className="grid gap-3">
          <label className={FIELD}>{t('imessage.address')}
            <select className="admin-input" data-imessage-address
              disabled={change.isPending || status.addresses.length === 0}
              onChange={(event) => save({ address: event.target.value })} value={address}>
              {status.addresses.length === 0 ? <option value="">{t('imessage.addressWaiting')}</option> : null}
              {status.addresses.map((entry) => (
                <option key={entry.address} value={entry.address}>
                  {t(entry.kind === 'phone' ? 'imessage.addressPhone' : 'imessage.addressEmail',
                    { address: entry.address })}
                </option>
              ))}
            </select>
          </label>
          <label className={FIELD}>{t('imessage.where')}
            <select className="admin-input" data-imessage-mode disabled={change.isPending}
              onChange={(event) => save({ mode: event.target.value === 'assistant' ? 'assistant' : 'clients' })}
              value={mode}>
              <option value="clients">{t('imessage.whereClients')}</option>
              <option value="assistant">{t('imessage.whereAssistant')}</option>
            </select>
          </label>
        </div>
      ) : null}
      {line ? <IMessageState id={stateId} line={line} /> : null}
      {change.isError ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">
          {formErrorMessage(change.error, t('imessage.saveFailed'))}
        </p>
      ) : null}
      {status.enabled && mode === 'clients' && clientsPath ? (
        <button className="justify-self-start text-sm text-[color:var(--lnk)] hover:underline"
          data-imessage-open-clients onClick={() => void navigate(clientsPath)} type="button">
          {t('imessage.openClients')}
        </button>
      ) : null}
      {status.enabled ? (
        <p className="text-xs text-[color:var(--tx3)]">
          {t(mode === 'clients' ? 'imessage.sendingClients' : 'imessage.sending')}
        </p>
      ) : null}
    </Section>
  )
}
