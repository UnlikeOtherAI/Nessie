import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DASHBOARD_METRIC_ICONS,
  type DashboardMetricIcon,
  type DashboardTone,
  type DashboardWidgetKind,
} from '@nessie/schemas'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useDashboardSources, type DashboardSourceRecord } from '../../../facades/dashboards/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAsyncAction } from '../../../hooks/useAsyncAction'
import { Button } from '../../primitives/Button'
import { Notice } from '../../primitives/Notice'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { SidePanel } from '../../shared/SidePanel'
import { DASHBOARD_METRIC_ICON_LABEL_KEYS } from './DashboardMetricIcon'

type Column = { key: string; label: string; type: string }
type SlotFilter = (columns: Column[]) => Column[]
type SlotSpec = { filter: SlotFilter; labelKey: string }
type BuildArgs = {
  columns: Column[]
  presentation: { title: string; tone: DashboardTone }
  primary: string
  secondary: string
  sourceId: string
  statIcon: DashboardMetricIcon | ''
}
type WidgetKindSpec = {
  build: (args: BuildArgs) => Record<string, unknown>
  labelKey: string
  primary?: SlotSpec
  questionKey: string
  secondary?: SlotSpec
}

const TONES: DashboardTone[] = ['neutral', 'accent', 'info', 'success', 'warning', 'danger']
const numeric: SlotFilter = (columns) => columns.filter((column) => column.type === 'number')
const temporal: SlotFilter = (columns) =>
  columns.filter((column) => ['datetime', 'string', 'number'].includes(column.type))
const categorical: SlotFilter = (columns) =>
  columns.filter((column) => ['string', 'boolean', 'number'].includes(column.type))
const labelOf = (columns: Column[], key: string) => columns.find((column) => column.key === key)?.label ?? key

const WIDGET_KIND_SPECS: Record<DashboardWidgetKind, WidgetKindSpec> = {
  stat: {
    labelKey: 'numberCard',
    questionKey: 'question_number',
    primary: { filter: numeric, labelKey: 'field_value' },
    build: ({ primary, statIcon }) => ({
      binding: { higherIsBetter: true, value: primary },
      options: statIcon ? { icon: statIcon } : {},
    }),
  },
  timeseries: {
    labelKey: 'trend',
    questionKey: 'question_trend',
    primary: { filter: numeric, labelKey: 'field_value' },
    secondary: { filter: temporal, labelKey: 'timeAxis' },
    build: ({ columns, presentation, primary, secondary }) => ({
      binding: { series: [{ key: primary, label: labelOf(columns, primary) }], x: secondary },
      presentation: { ...presentation, legend: 'bottom' as const },
    }),
  },
  bar: {
    labelKey: 'breakdown',
    questionKey: 'question_breakdown',
    primary: { filter: numeric, labelKey: 'field_value' },
    secondary: { filter: categorical, labelKey: 'field_category' },
    build: ({ columns, primary, secondary }) => ({
      binding: { category: secondary, series: [{ key: primary, label: labelOf(columns, primary) }] },
    }),
  },
  donut: {
    labelKey: 'composition',
    questionKey: 'question_composition',
    primary: { filter: numeric, labelKey: 'field_value' },
    secondary: { filter: categorical, labelKey: 'field_category' },
    build: ({ presentation, primary, secondary }) => ({
      binding: { category: secondary, value: primary },
      presentation: { ...presentation, legend: 'bottom' as const },
    }),
  },
  gauge: {
    labelKey: 'target',
    questionKey: 'question_target',
    primary: { filter: numeric, labelKey: 'currentValue' },
    secondary: { filter: numeric, labelKey: 'targetValue' },
    build: ({ primary, secondary }) => ({ binding: { target: secondary, value: primary } }),
  },
  scatter: {
    labelKey: 'correlation',
    questionKey: 'question_correlation',
    primary: { filter: numeric, labelKey: 'yValue' },
    secondary: { filter: numeric, labelKey: 'xValue' },
    build: ({ primary, secondary }) => ({ binding: { x: secondary, y: primary } }),
  },
  table: {
    labelKey: 'table',
    questionKey: 'question_table',
    build: ({ columns }) => ({
      binding: { columns: columns.slice(0, 6).map(({ key, label }) => ({ key, label })) },
    }),
  },
  status: {
    labelKey: 'status',
    questionKey: 'question_status',
    primary: { filter: categorical, labelKey: 'stateColumn' },
    build: ({ primary }) => ({ binding: { state: primary, stateMap: {} } }),
  },
}

const CATALOGUE_KINDS = Object.keys(WIDGET_KIND_SPECS) as DashboardWidgetKind[]

const columnsOf = (source: DashboardSourceRecord | undefined): Column[] =>
  (source?.outputColumns as Column[] | undefined) ?? []

const Field = ({ children, label }: { children: ReactNode; label: string }) => (
  <label className="flex flex-col gap-1">
    <span className="text-[11px] uppercase tracking-wide text-[color:var(--tx3)]">{label}</span>
    {children}
  </label>
)

const ColumnSelect = ({
  columns,
  emptyLabel,
  label,
  onChange,
  value,
}: {
  columns: Column[]
  emptyLabel: string
  label: string
  onChange: (value: string) => void
  value: string
}) => (
  <Field label={label}>
    <select className="admin-input" onChange={(event) => onChange(event.target.value)} value={value}>
      <option value="">{emptyLabel}</option>
      {columns.map((column) => (
        <option key={column.key} value={column.key}>
          {column.label} ({column.type})
        </option>
      ))}
    </select>
  </Field>
)

export const AddWidgetPanel = ({
  dashboardId,
  onAdded,
  onClose,
  onOpenDesigner,
}: {
  dashboardId: string
  onAdded: () => void
  onClose: () => void
  onOpenDesigner?: () => void
}) => {
  const { t } = useTranslation('dashboards')
  const navigate = useOpenRoute()
  const client = useApiClient()
  const { data: sources, isLoading: sourcesLoading } = useDashboardSources()
  const hasNoSources = !sourcesLoading && (sources?.length ?? 0) === 0

  const [kind, setKind] = useState<DashboardWidgetKind | null>(null)
  const [sourceId, setSourceId] = useState('')
  const [title, setTitle] = useState('')
  const [tone, setTone] = useState<DashboardTone>('neutral')
  const [primary, setPrimary] = useState('')
  const [secondary, setSecondary] = useState('')
  const [statIcon, setStatIcon] = useState<DashboardMetricIcon | ''>('')

  const source = useMemo(() => sources?.find((candidate) => candidate.id === sourceId), [sources, sourceId])
  const columns = columnsOf(source)
  const spec = kind ? WIDGET_KIND_SPECS[kind] : null

  const canSave = Boolean(
    kind && spec && sourceId && title.trim() && (!spec.primary || primary) && (!spec.secondary || secondary),
  )

  const submitWidget = useCallback(async () => {
    if (!kind || !spec) return
    const presentation = { title: title.trim() || 'Untitled', tone }
    const definition = {
      kind,
      presentation,
      schemaVersion: 1 as const,
      sourceId,
      ...spec.build({ columns, presentation, primary, secondary, sourceId, statIcon }),
    }
    await client.post(`/api/v1/integrations/dashboards/${dashboardId}/widgets`, definition)
    onAdded()
    onClose()
  }, [client, columns, dashboardId, kind, onAdded, onClose, primary, secondary, sourceId, spec, statIcon, title, tone])

  const formatError = useCallback((caught: unknown) => formErrorMessage(caught, t('couldNotAdd')), [t])
  const { error, pending: saving, run: save } = useAsyncAction(submitWidget, formatError)

  return (
    <SidePanel className="shrink-0" onClose={onClose} title={t('addWidget')}>
      <div className="flex flex-col gap-3" data-testid="add-widget-panel">
        {hasNoSources ? (
          <Notice data-testid="add-widget-no-sources" size="sm" tone="neutral">
            <p className="font-medium text-[color:var(--tx)]">{t('noSourcesTitle')}</p>
            <p className="mt-1">{t('noSourcesBody')}</p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {onOpenDesigner ? (
                <button
                  className="admin-button admin-button-primary"
                  onClick={onOpenDesigner}
                  type="button"
                >
                  {t('openDesigner')}
                </button>
              ) : null}
              <button
                className="admin-button admin-button-secondary"
                onClick={() => {
                  onClose()
                  void navigate('/admin/apps')
                }}
                type="button"
              >
                {t('openAppsAndConnections')}
              </button>
            </div>
          </Notice>
        ) : null}
        {!kind || !spec ? (
          <ul className="flex flex-col gap-1.5">
            {CATALOGUE_KINDS.map((entryKind) => {
              const entry = WIDGET_KIND_SPECS[entryKind]
              return (
                <li key={entryKind}>
                  <button
                    className="w-full rounded border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] px-3 py-2 text-left"
                    data-testid={`widget-kind-${entryKind}`}
                    onClick={() => setKind(entryKind)}
                    type="button"
                  >
                    <div className="text-sm font-medium text-[color:var(--tx)]">{t(entry.labelKey)}</div>
                    <div className="text-xs text-[color:var(--tx3)]">{t(entry.questionKey)}</div>
                  </button>
                </li>
              )
            })}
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
                disabled={hasNoSources}
                onChange={(event) => {
                  setSourceId(event.target.value)
                  setPrimary('')
                  setSecondary('')
                }}
                value={sourceId}
              >
                <option value="">{t('chooseSource')}</option>
                {(sources ?? []).map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>{candidate.name}</option>
                ))}
              </select>
            </Field>

            {sourceId && spec.primary ? (
              <ColumnSelect
                columns={spec.primary.filter(columns)}
                emptyLabel={t('chooseColumn')}
                label={t(spec.primary.labelKey)}
                onChange={setPrimary}
                value={primary}
              />
            ) : null}

            {sourceId && spec.secondary ? (
              <ColumnSelect
                columns={spec.secondary.filter(columns)}
                emptyLabel={t('chooseColumn')}
                label={t(spec.secondary.labelKey)}
                onChange={setSecondary}
                value={secondary}
              />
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
                    <option key={icon} value={icon}>{t(DASHBOARD_METRIC_ICON_LABEL_KEYS[icon])}</option>
                  ))}
                </select>
              </Field>
            ) : null}

            <ChoiceGroup
              label={t('tone')}
              onChange={setTone}
              options={TONES.map((candidate) => ({ label: t(`tone_${candidate}`), value: candidate }))}
              value={tone}
            />

            {error ? <p className="text-xs text-[color:var(--danger-text)]">{error}</p> : null}

            <Button
              className="mt-1"
              data-testid="add-widget-save"
              disabled={!canSave}
              loading={saving}
              onClick={() => void save()}
              variant="primary"
            >
              {saving ? t('adding') : t('addWidget')}
            </Button>
          </>
        )}
      </div>
    </SidePanel>
  )
}
