import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsServiceCalendarOperation, CommsServiceCapabilityKind } from '@nessie/schemas'

import { Checkbox } from '../../../primitives/Checkbox'
import { TabBar } from '../../../primitives/TabBar'
import { FormField } from '../../../shared/FormField'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { useApp, useApps } from '../../../../facades/apps/hooks'
import { useCommsConnections } from '../../../../facades/connections/hooks'
import type { DraftIssue, ServiceDraft } from './service-draft'

const KINDS: readonly CommsServiceCapabilityKind[] = ['team_browser', 'connector', 'calendar']
const OPERATIONS: readonly CommsServiceCalendarOperation[] = ['freebusy', 'create']

type Props = {
  draft: ServiceDraft
  issue: DraftIssue | undefined
  onChange: (patch: Partial<ServiceDraft>) => void
}

/** A connected app's account and the tools of it the job may call. */
const ConnectorPicker = ({ draft, onChange }: Omit<Props, 'issue'>) => {
  const { t } = useTranslation('comms')
  const apps = useApps({ installed: true })
  const current = draft.connectorContext?.instanceId === draft.instanceId ? draft.connectorContext : null
  const [slug, setSlug] = useState(current?.appKey ?? '')
  const app = useApp(slug || undefined)
  const installed = apps.data?.response.apps ?? []
  // A previous app may remain in the query while the new selection loads.
  const selectedApp = app.isPlaceholderData ? undefined : app.data
  const connections = selectedApp?.connections ?? []
  const tools = selectedApp?.capabilities.tools ?? []
  const currentInApp = connections.some((connection) => connection.id === draft.instanceId)
  const retainedTools = draft.toolNames.filter((name) =>
    !currentInApp || !tools.some((tool) => tool.name === name))
  const toggleTool = (name: string, on: boolean) => onChange({
    toolNames: on ? [...draft.toolNames, name] : draft.toolNames.filter((item) => item !== name),
  })
  if (apps.isSuccess && installed.length === 0 && !draft.instanceId) {
    return <p className="text-sm text-[color:var(--tx3)]">{t('services.dialog.noApps')}</p>
  }
  return (
    <div className="grid gap-3">
      <FormField label={t('services.dialog.app')}>
        <Select onChange={(event) => setSlug(event.target.value)} value={slug}>
          <option value="">{draft.instanceId && !slug ? t('services.dialog.currentConnection')
            : t('services.dialog.chooseApp')}</option>
          {current && !installed.some((item) => (item.slug ?? item.id) === current.appKey)
            ? <option value={current.appKey}>{current.appName}</option> : null}
          {installed.map((item) => <option key={item.id} value={item.slug ?? item.id}>{item.displayName}</option>)}
        </Select>
      </FormField>
      {slug || draft.instanceId ? (
        <FormField label={t('services.dialog.connection')}>
          <Select onChange={(event) => onChange({ instanceId: event.target.value,
            ...(event.target.value !== draft.instanceId ? { toolNames: [], connectorContext: null } : {}) })}
            value={draft.instanceId}>
            <option value="">{t('services.dialog.chooseAccount')}</option>
            {draft.instanceId && !currentInApp ? <option value={draft.instanceId}>
              {current?.accountName ?? t('services.dialog.currentConnection')}
            </option> : null}
            {connections.map((connection) => (
              <option key={connection.id} value={connection.id}>{connection.displayName}</option>
            ))}
          </Select>
        </FormField>
      ) : null}
      {currentInApp && tools.length > 0 ? (
        <fieldset className="grid gap-1">
          <legend className="form-field-label">{t('services.dialog.tools')}</legend>
          {tools.map((tool) => (
            <Checkbox checked={draft.toolNames.includes(tool.name)} description={tool.description} key={tool.name}
              label={tool.name} onChange={(on) => toggleTool(tool.name, on)} />
          ))}
        </fieldset>
      ) : null}
      {retainedTools.length > 0 ? (
        <p className="text-xs text-[color:var(--tx3)]">{retainedTools.join(', ')}</p>
      ) : null}
    </div>
  )
}

/** One Google account of the person's, one of its calendars, and what the job may do there. */
const CalendarPicker = ({ draft, onChange }: Omit<Props, 'issue'>) => {
  const { t } = useTranslation('comms')
  const connections = useCommsConnections()
  const accounts = (connections.data?.connections ?? []).filter((connection) => connection.provider === 'google')
  const toggle = (operation: CommsServiceCalendarOperation, on: boolean) => onChange({
    operations: on ? [...draft.operations, operation] : draft.operations.filter((item) => item !== operation),
  })
  return (
    <div className="grid gap-3">
      {connections.isSuccess && accounts.length === 0 ? (
        <p className="text-sm text-[color:var(--tx3)]">{t('services.dialog.noCalendarAccounts')}</p>
      ) : (
        <FormField label={t('services.dialog.calendarAccount')}>
          <Select onChange={(event) => onChange({ accountId: event.target.value })} value={draft.accountId}>
            <option value="">{t('services.dialog.chooseAccount')}</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>{account.externalUserId}</option>
            ))}
          </Select>
        </FormField>
      )}
      <FormField help={t('services.dialog.calendarIdHelp')} label={t('services.dialog.calendarId')}>
        <Input onChange={(event) => onChange({ calendarId: event.target.value })} value={draft.calendarId} />
      </FormField>
      <fieldset className="grid gap-1">
        <legend className="form-field-label">{t('services.dialog.operations')}</legend>
        {OPERATIONS.map((operation) => (
          <Checkbox checked={draft.operations.includes(operation)} key={operation}
            label={t(`services.dialog.operationChoices.${operation}`)} onChange={(on) => toggle(operation, on)} />
        ))}
      </fieldset>
    </div>
  )
}

/**
 * What the job may use, and nothing else: the team's signed-in browser on the
 * websites named, the chosen tools of one connected app, or one calendar.
 */
export const ServiceCapabilityEditor = ({ draft, issue, onChange }: Props) => {
  const { t } = useTranslation('comms')
  const headingId = useId()
  return (
    <div aria-labelledby={headingId} className="grid gap-3" data-testid="service-capability" role="group">
      <span className="form-field-label" id={headingId}>{t('services.dialog.capability')}</span>
      <TabBar ariaLabel={t('services.dialog.capability')} onChange={(kind) => onChange({ kind })} role="radiogroup"
        items={KINDS.map((kind) => ({ label: t(`services.dialog.kinds.${kind}`), value: kind }))} touchTarget
        value={draft.kind} />
      {draft.kind === 'team_browser' ? (
        <FormField help={t('services.dialog.originsHelp')} label={t('services.dialog.origins')}>
          <Textarea onChange={(event) => onChange({ origins: event.target.value })} rows={3}
            placeholder="https://booking.example.com" value={draft.origins} />
        </FormField>
      ) : draft.kind === 'connector' ? (
        <ConnectorPicker draft={draft} onChange={onChange} />
      ) : (
        <CalendarPicker draft={draft} onChange={onChange} />
      )}
      {issue ? (
        <p className="text-xs text-[color:var(--danger-text)]">
          {t(`services.issues.capability.${issue.code}`, { value: issue.value })}
        </p>
      ) : null}
    </div>
  )
}
