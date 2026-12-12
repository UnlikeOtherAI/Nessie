/**
 * Add a widget: pick the question, pick the source, fill the slots.
 *
 * The catalogue leads with the QUESTION each kind answers rather than its name,
 * because "what is the number now?" is how someone actually chooses, and it is
 * the same framing the agent tool descriptions use — one vocabulary whether you
 * click or ask.
 *
 * Every control here is bounded by the contract: the kind list is the closed
 * enum, the field pickers only offer columns the chosen source declares with a
 * type the slot accepts, and tone is a role rather than a colour. A person
 * cannot express a widget an agent could not, or vice versa.
 */

import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DASHBOARD_METRIC_ICONS,
  type DashboardMetricIcon,
  type DashboardTone,
  type DashboardWidgetKind,
} from '@nessie/schemas'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useDashboardSources, type DashboardSourceRecord } from '../../../facades/dashboards/hooks'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { SidePanel } from '../../shared/SidePanel'
import { DASHBOARD_METRIC_ICON_LABEL_KEYS } from './DashboardMetricIcon'
import { formErrorMessage } from '../../../facades/forms/form-errors'

const CATALOGUE: { kind: DashboardWidgetKind; questionKey: string; labelKey: string }[] = [
  { kind: 'stat', labelKey: 'numberCard', questionKey: 'question_number' },
  { kind: 'timeseries', labelKey: 'trend', questionKey: 'question_trend' },
  { kind: 'bar', labelKey: 'breakdown', questionKey: 'question_breakdown' },
  { kind: 'donut', labelKey: 'composition', questionKey: 'question_composition' },
  { kind: 'gauge', labelKey: 'target', questionKey: 'question_target' },
  { kind: 'scatter', labelKey: 'correlation', questionKey: 'question_correlation' },
  { kind: 'table', labelKey: 'table', questionKey: 'question_table' },
  { kind: 'status', labelKey: 'status', questionKey: 'question_status' },
]

const TONES: DashboardTone[] = ['neutral', 'accent', 'info', 'success', 'warning', 'danger']

type Column = { key: string; label: string; type: string }

const columnsOf = (source: DashboardSourceRecord | undefined): Column[] =>
  (source?.outputColumns as Column[] | undefined) ?? []

/** Which column types each slot will accept — the same rule the server applies. */
const numeric = (columns: Column[]) => columns.filter((column) => column.type === 'number')
const temporal = (columns: Column[]) =>
  columns.filter((column) => ['datetime', 'string', 'number'].includes(column.type))
const categorical = (columns: Column[]) =>
  columns.filter((column) => ['string', 'boolean', 'number'].includes(column.type))

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="flex flex-col gap-1">
    <span className="text-[11px] uppercase tracking-wide text-[color:var(--tx3)]">
      {label}
    </span>
    {children}
  </label>
)

export const AddWidgetPanel = ({
  dashboardId,
  onClose,
  onAdded,
}: {
  dashboardId: string
  onClose: () => void
  onAdded: () => void
}) => {
  const { t } = useTranslation('dashboards')
  const client = useApiClient()
  const { data: sources } = useDashboardSources()

  const [kind, setKind] = useState<DashboardWidgetKind | null>(null)
  const [sourceId, setSourceId] = useState('')
  const [title, setTitle] = useState('')
  const [tone, setTone] = useState<DashboardTone>('neutral')
  const [primary, setPrimary] = useState('')
  const [secondary, setSecondary] = useState('')
  const [statIcon, setStatIcon] = useState<DashboardMetricIcon | ''>('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const source = useMemo(
    () => sources?.find((candidate) => candidate.id === sourceId),
    [sources, sourceId],
  )
  const columns = columnsOf(source)

  /** Builds the same definition shape an agent emits. */
  const buildDefinition = (): unknown => {
    const presentation = { title: title.trim() || 'Untitled', tone }
    const base = { schemaVersion: 1 as const, sourceId, presentation }
    switch (kind) {
      case 'stat':
        return {
          ...base,
          kind,
          binding: { value: primary, higherIsBetter: true },
          options: statIcon ? { icon: statIcon } : {},
        }
      case 'timeseries':
        return {
          ...base,
          kind,
          presentation: { ...presentation, legend: 'bottom' as const },
          binding: {
            x: secondary,
            series: [{ key: primary, label: columns.find((c) => c.key === primary)?.label ?? primary }],
          },
        }
      case 'bar':
        return {
          ...base,
          kind,
          binding: {
            category: secondary,
            series: [{ key: primary, label: columns.find((c) => c.key === primary)?.label ?? primary }],
          },
        }
      case 'donut':
        return {
          ...base,
          kind,
          presentation: { ...presentation, legend: 'bottom' as const },
          binding: { category: secondary, value: primary },
        }
      case 'gauge':
        return { ...base, kind, binding: { value: primary, target: secondary } }
      case 'scatter':
        return { ...base, kind, binding: { x: secondary, y: primary } }
      case 'table':
        return {
          ...base,
          kind,
          binding: {
            columns: columns.slice(0, 6).map((column) => ({ key: column.key, label: column.label })),
          },
        }
      case 'status':
        return {
          ...base,
          kind,
          binding: { state: primary, stateMap: {} },
        }
      default:
        return null
    }
  }

  const canSave = Boolean(kind && sourceId && title.trim()
    && (kind === 'table' || primary)
    && (!['timeseries', 'bar', 'donut', 'gauge', 'scatter'].includes(kind) || Boolean(secondary)))

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      await client.post(`/api/v1/integrations/dashboards/${dashboardId}/widgets`, buildDefinition())
      onAdded()
      onClose()
    } catch (caught) {
      // Server prose is not UI copy; the form mapper retains safe field-level
      // validation while localizing the form-level fallback.
      setError(formErrorMessage(caught, t('couldNotAdd')))
    } finally {
      setSaving(false)
    }
  }

  return (
    <SidePanel className="shrink-0" onClose={onClose} title={t('addWidget')}>
      <div className="flex flex-col gap-3" data-testid="add-widget-panel">
        {!kind ? (
          <ul className="flex flex-col gap-1.5">
            {CATALOGUE.map((entry) => (
              <li key={entry.kind}>
                <button
                  className="w-full rounded border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] px-3 py-2 text-left"
                  onClick={() => setKind(entry.kind)}
                  type="button"
                  data-testid={`widget-kind-${entry.kind}`}
                >
                  <div className="text-sm font-medium text-[color:var(--tx)]">
                    {t(entry.labelKey)}
                  </div>
                  <div className="text-xs text-[color:var(--tx3)]">
                    {t(entry.questionKey)}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <>
            <button
              className="w-fit text-xs text-[color:var(--tx3)] underline"
              onClick={() => setKind(null)}
              type="button"
            >
              {t('chooseKind')}
            </button>

            <Field label={t('title')}>
              <input
                className="admin-input"
                onChange={(event) => setTitle(event.target.value)}
                placeholder={t('requestsPerDay')}
                value={title}
              />
            </Field>

            <Field label={t('dataSource')}>
              <select
                className="admin-input"
                onChange={(event) => {
                  setSourceId(event.target.value)
                  setPrimary('')
                  setSecondary('')
                }}
                value={sourceId}
              >
                <option value="">{t('chooseSource')}</option>
                {(sources ?? []).map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name}
                  </option>
                ))}
              </select>
            </Field>

            {sourceId && kind !== 'table' ? (
              <Field label={
                kind === 'status'
                  ? t('stateColumn')
                  : kind === 'scatter'
                    ? t('yValue')
                    : kind === 'gauge'
                      ? t('currentValue')
                      : t('field_value')
              }>
                <select
                  className="admin-input"
                  onChange={(event) => setPrimary(event.target.value)}
                  value={primary}
                >
                  <option value="">{t('chooseColumn')}</option>
                  {(kind === 'status' ? categorical(columns) : numeric(columns)).map((column) => (
                    <option key={column.key} value={column.key}>
                      {column.label} ({column.type})
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}

            {sourceId && ['timeseries', 'bar', 'donut', 'gauge', 'scatter'].includes(kind) ? (
              <Field label={
                kind === 'timeseries'
                  ? t('timeAxis')
                  : kind === 'scatter'
                    ? t('xValue')
                    : kind === 'gauge'
                      ? t('targetValue')
                      : t('field_category')
              }>
                <select
                  className="admin-input"
                  onChange={(event) => setSecondary(event.target.value)}
                  value={secondary}
                >
                  <option value="">{t('chooseColumn')}</option>
                  {(kind === 'timeseries'
                    ? temporal(columns)
                    : kind === 'gauge' || kind === 'scatter'
                      ? numeric(columns)
                      : categorical(columns)).map((column) => (
                    <option key={column.key} value={column.key}>
                      {column.label} ({column.type})
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}

            {kind === 'stat' ? (
              <Field label={t('cardIcon')}>
                <select
                  className="admin-input"
                  data-testid="stat-icon-select"
                  onChange={(event) => {
                    const value = event.target.value
                    setStatIcon(
                      DASHBOARD_METRIC_ICONS.includes(value as DashboardMetricIcon)
                        ? value as DashboardMetricIcon
                        : '',
                    )
                  }}
                  value={statIcon}
                >
                  <option value="">{t('noIcon')}</option>
                  {DASHBOARD_METRIC_ICONS.map((icon) => (
                    <option key={icon} value={icon}>
                      {t(DASHBOARD_METRIC_ICON_LABEL_KEYS[icon])}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}

            <ChoiceGroup
              label={t('tone')}
              onChange={setTone}
              options={TONES.map((candidate) => ({
                label: t(`tone_${candidate}`),
                value: candidate,
              }))}
              value={tone}
            />

            {error ? (
              <p className="text-xs text-[color:var(--danger-text)]">
                {error}
              </p>
            ) : null}

            <button
              className="admin-button admin-button-primary mt-1"
              disabled={!canSave || saving}
              onClick={() => void save()}
              type="button"
              data-testid="add-widget-save"
            >
              {saving ? t('adding') : t('addWidget')}
            </button>
          </>
        )}
      </div>
    </SidePanel>
  )
}
