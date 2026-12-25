import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  CheckRegisterMonitorInput,
  CreateRegisterMonitorInput,
  FinanceRegisterChangeEvent,
  FinanceRegisterMonitor,
  RegisterMonitorStatus,
} from '../../../../facades/finance-compliance/api'
import type { FinanceEntity } from '../../../../facades/finance-entities/api'
import { Button } from '../../../primitives/Button'
import { Icon } from '../../../primitives/icons'
import { Pill, type PillTone } from '../../../primitives/Pill'
import { CountryFlag } from '../../../shared/CountryFlag'
import { Section } from '../../../shared/PageBody'
import { RowList } from '../../../shared/RowList'
import { ComplianceRow } from './ComplianceRow'
import { MonitorRegisterForm, RecordRegisterCheckForm } from './RegisterForms'

type NationalRegistersPanelProps = {
  busy: boolean
  entities: readonly FinanceEntity[]
  monitors: readonly FinanceRegisterMonitor[]
  recentChanges: readonly FinanceRegisterChangeEvent[]
  selectedEntityId: string
  onUpsertMonitor: (input: CreateRegisterMonitorInput) => Promise<boolean>
  onCheckMonitor: (monitorId: string, input: CheckRegisterMonitorInput) => Promise<boolean>
  onAcknowledgeChange: (eventId: string) => Promise<boolean>
}

const STATUS_TONE: Record<RegisterMonitorStatus, PillTone> = {
  pending: 'muted',
  ok: 'success',
  changed: 'warning',
  error: 'danger',
}

function formatCheckedAt(iso: string | null, language: string, neverLabel: string): string {
  if (!iso) return neverLabel
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat(language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

export function NationalRegistersPanel({
  busy,
  entities,
  monitors,
  recentChanges,
  selectedEntityId,
  onUpsertMonitor,
  onCheckMonitor,
  onAcknowledgeChange,
}: NationalRegistersPanelProps) {
  const { t, i18n } = useTranslation('finance')
  const [showAdd, setShowAdd] = useState(false)
  const [recordingId, setRecordingId] = useState<string | null>(null)

  return (
    <div className="grid min-w-0 gap-6" data-compliance-registers>
      <Section
        actions={
          !showAdd && entities.length > 0 ? (
            <Button disabled={busy} onClick={() => setShowAdd(true)} variant="secondary">
              {t('compliance.actions.addMonitor')}
            </Button>
          ) : undefined
        }
        description={t('compliance.registers.intro')}
        title={t('compliance.registers.monitorsHeading')}
      >
        {showAdd && (
          <MonitorRegisterForm
            busy={busy}
            defaultEntityId={selectedEntityId}
            entities={entities}
            onCancel={() => setShowAdd(false)}
            onSubmit={async (input) => {
              const ok = await onUpsertMonitor(input)
              if (ok) setShowAdd(false)
              return ok
            }}
          />
        )}

        {monitors.length === 0 ? (
          <p className="text-sm text-[color:var(--tx2)]" role="status">
            {t('compliance.registers.empty')}
          </p>
        ) : (
          <RowList label={t('compliance.registers.monitorsHeading')}>
            {monitors.map((monitor) => {
              const isRecording = recordingId === monitor.id
              const checkedLabel = formatCheckedAt(
                monitor.lastCheckedAt,
                i18n.language,
                t('compliance.registers.neverChecked'),
              )
              return (
                <ComplianceRow
                  key={monitor.id}
                  data={{ 'data-compliance-monitor-id': monitor.id }}
                  leading={<CountryFlag country={monitor.countryCode} />}
                  subtitle={
                    <span>
                      {`${monitor.entityName} · ${monitor.externalCompanyId} · `}
                      {t('compliance.registers.lastChecked', { when: checkedLabel })}
                      {monitor.lastError ? ` · ${monitor.lastError}` : ''}
                    </span>
                  }
                  title={
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <span>{monitor.registerName}</span>
                      <Pill radius="chip" size="sm" tone={STATUS_TONE[monitor.lastStatus]} uppercase={false}>
                        {t(`compliance.monitorStatuses.${monitor.lastStatus}`)}
                      </Pill>
                      <Pill radius="chip" size="sm" tone="outline" uppercase={false}>
                        {t(`compliance.monitorModes.${monitor.monitorMode}`)}
                      </Pill>
                    </span>
                  }
                  trailing={
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        className="admin-button admin-button-secondary admin-button-compact inline-flex gap-1"
                        href={monitor.portalUrl}
                        rel="noopener noreferrer"
                        target="_blank"
                      >
                        <span>{t('compliance.actions.openPortal')}</span>
                        <Icon name="arrowUpRight" size="xs" />
                      </a>
                      {monitor.monitorMode === 'auto_api' && (
                        <Button
                          compact
                          disabled={busy}
                          onClick={() => { void onCheckMonitor(monitor.id, { applyChanges: true }) }}
                          variant="secondary"
                        >
                          {t('compliance.actions.checkNow')}
                        </Button>
                      )}
                      <Button
                        compact
                        disabled={busy}
                        onClick={() => setRecordingId(isRecording ? null : monitor.id)}
                        variant="secondary"
                      >
                        {t('compliance.actions.recordCheck')}
                      </Button>
                    </div>
                  }
                  wrapTitle
                >
                  {isRecording && (
                    <RecordRegisterCheckForm
                      busy={busy}
                      monitor={monitor}
                      onCancel={() => setRecordingId(null)}
                      onSubmit={async (snapshot) => {
                        const ok = await onCheckMonitor(monitor.id, {
                          manualSnapshot: snapshot,
                          recordedBy: 'manual',
                          applyChanges: true,
                        })
                        if (ok) setRecordingId(null)
                        return ok
                      }}
                    />
                  )}
                </ComplianceRow>
              )
            })}
          </RowList>
        )}
      </Section>

      <Section title={t('compliance.registers.changesHeading')}>
        {recentChanges.length === 0 ? (
          <p className="text-sm text-[color:var(--tx2)]" role="status">
            {t('compliance.registers.noChanges')}
          </p>
        ) : (
          <RowList label={t('compliance.registers.changesHeading')}>
            {recentChanges.map((change) => (
              <ComplianceRow
                key={change.id}
                data={{ 'data-compliance-change-id': change.id }}
                leading={<CountryFlag country={change.countryCode} />}
                subtitle={
                  <span>
                    {`${change.entityName} · ${change.registerCode} · `}
                    {formatCheckedAt(change.detectedAt, i18n.language, change.detectedAt)}
                    {change.publishedDate ? ` · ${change.publishedDate}` : ''}
                  </span>
                }
                title={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span>{change.summary}</span>
                    <Pill
                      radius="chip"
                      size="sm"
                      tone={change.acknowledgedAt ? 'muted' : 'warning'}
                      uppercase={false}
                    >
                      {change.acknowledgedAt
                        ? t('compliance.registers.acknowledged')
                        : t('compliance.registers.needsReview')}
                    </Pill>
                  </span>
                }
                trailing={
                  !change.acknowledgedAt ? (
                    <Button
                      compact
                      disabled={busy}
                      onClick={() => { void onAcknowledgeChange(change.id) }}
                      variant="secondary"
                    >
                      {t('compliance.actions.acknowledge')}
                    </Button>
                  ) : undefined
                }
                wrapTitle
              >
                {change.diffs.length > 0 && (
                  <div className="mt-2 grid gap-1 text-xs text-[color:var(--tx2)]">
                    {change.diffs.map((diff) => (
                      <div key={`${change.id}-${diff.field}`} className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-[color:var(--tx)]">{diff.field}:</span>
                        <span className="line-through opacity-75">{diff.before ?? '—'}</span>
                        <span aria-hidden="true">→</span>
                        <span className="font-medium text-[color:var(--tx)]">{diff.after ?? '—'}</span>
                      </div>
                    ))}
                  </div>
                )}
              </ComplianceRow>
            ))}
          </RowList>
        )}
      </Section>
    </div>
  )
}
