import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'

import type { DeploymentModelRecord, ModelRequestShape } from '../../../facades/inference-models/hooks'
import { Skeleton } from '../../primitives/Skeleton'
import { Switch } from '../../primitives/Switch'
import { ExpandableTable } from '../../shared/ExpandableTable'
import { Select } from '../../shared/FormControls'
import { modelUsageLabel } from './ModelAgentsDialog'

/**
 * Every model this deployment can run, and whether this organisation allows it.
 *
 * One row is one Ledger provider/model pair. The switch is the decision the row
 * exists for; the agent count beside it is what makes that decision safe to
 * make, because switching off a pair three agents are pinned to is a different
 * act from switching off one nobody uses. Test is the second decision — "does
 * this actually answer?" — and its result renders in the row that produced it.
 *
 * A pair Ledger also serves as Anthropic Messages carries a third decision
 * under its name: which wire shape runs speak to it. It appears only where
 * there is something to decide — a pair served on Chat Completions alone says
 * nothing — and only the organisation decides it.
 */

export type DeploymentModelsTableProps = {
  emptyMessage: string
  isLoading: boolean
  models: DeploymentModelRecord[]
  /**
   * Present at the organisation scope, where the wire shape is decided; a
   * team reads the organisation's choice.
   */
  onRequestShapeChange?: (model: DeploymentModelRecord, requestShape: ModelRequestShape) => void
  /** Opens the agents behind a row's count: every count is a doorway to them. */
  onShowAgents: (model: DeploymentModelRecord) => void
  onTest: (model: DeploymentModelRecord) => void
  onToggle: (model: DeploymentModelRecord, enabled: boolean) => void
  pendingPair: string | null
  /** The pair whose request shape is being written. */
  shapePendingPair?: string | null
  /** The last test result, keyed `provider/model`, rendered in its own row. */
  testResults: Record<string, { latencyMs: number; message: string; ok: boolean }>
  /** Present when Test is not this viewer's: the button stays, disabled, saying who can. */
  testUnavailableReason?: string
  testingPair: string | null
  togglePending: boolean
}

const SKELETON_ROWS = 6

export const pairId = (model: { model: string; provider: string }): string =>
  `${model.provider}/${model.model}`

const TableFrame = ({ children, label }: { children: React.ReactNode; label: string }) => (
  <ExpandableTable
    className="overflow-hidden rounded-xl border border-[color:var(--sep)]"
    expandable={false}
    label={label}
  >
    <table className="admin-table w-full border-collapse">{children}</table>
  </ExpandableTable>
)

const headerClass = [
  'px-3 py-2 text-left text-[11px] font-semibold uppercase',
  'tracking-[0.12em] text-[color:var(--tx3)]',
].join(' ')

const COLUMN_COUNT = 5

const REQUEST_SHAPE_KEYS: Record<ModelRequestShape, string> = {
  'anthropic-messages': 'models.requestShapes.anthropicMessages',
  'chat-completions': 'models.requestShapes.chatCompletions',
}

/**
 * How runs reach the pair, under its name. A select where the organisation
 * decides, the chosen shape in words where a team reads it; a pair with no
 * shape yet says it is offered to nobody until one is chosen.
 */
const RequestShape = ({
  model,
  onChange,
  pending,
}: {
  model: DeploymentModelRecord
  onChange?: ((requestShape: ModelRequestShape) => void) | undefined
  pending: boolean
}) => {
  const { t } = useTranslation('settingsConnections')
  if (!model.requestShapes.includes('anthropic-messages')) return null
  const unset = model.requestShape === null
  return (
    <div className="mt-1.5 grid gap-1">
      {onChange ? (
        <Select
          aria-label={t('models.table.requestShapeLabel', { model: model.displayName })}
          className="max-w-xs"
          disabled={pending}
          onChange={(event) => {
            if (event.target.value) onChange(event.target.value as ModelRequestShape)
          }}
          size="compact"
          value={model.requestShape ?? ''}
        >
          {unset ? <option value="">{t('models.requestShapeChoose')}</option> : null}
          {model.requestShapes.map((shape) => (
            <option key={shape} value={shape}>{t(REQUEST_SHAPE_KEYS[shape])}</option>
          ))}
        </Select>
      ) : (
        <div className="text-xs text-[color:var(--tx2)]">
          {t('models.table.requestShape')}
          {': '}
          {unset ? t('models.requestShapeChoose') : t(REQUEST_SHAPE_KEYS[model.requestShape ?? 'chat-completions'])}
        </div>
      )}
      {unset ? (
        <p className="text-xs text-[color:var(--warning-text)]">{t('models.requestShapeUnset')}</p>
      ) : null}
    </div>
  )
}

const getHeader = (t: (key: string) => string) => (
  <thead>
    <tr className="border-b border-[color:var(--sep)]">
      <th className={`${headerClass} pl-4`} scope="col">{t('models.table.model')}</th>
      <th className={`${headerClass} hidden md:table-cell`} scope="col">{t('models.table.provider')}</th>
      <th className={headerClass} scope="col">{t('models.table.inUse')}</th>
      <th className={headerClass} scope="col">{t('models.table.test')}</th>
      <th className={headerClass} scope="col">{t('models.table.available')}</th>
    </tr>
  </thead>
)

export const DeploymentModelsTable = ({
  emptyMessage,
  isLoading,
  models,
  onRequestShapeChange,
  onShowAgents,
  onTest,
  onToggle,
  pendingPair,
  shapePendingPair = null,
  testResults,
  testUnavailableReason,
  testingPair,
  togglePending,
}: DeploymentModelsTableProps) => {
  const { t } = useTranslation('settingsConnections')
  const header = getHeader(t)
  const label = t('models.table.label')
  if (isLoading) {
    return (
      <TableFrame label={label}>
        {header}
        <tbody>
          <tr>
            <td className="px-4 py-4" colSpan={COLUMN_COUNT}>
              <Skeleton count={SKELETON_ROWS} variant="list" />
            </td>
          </tr>
        </tbody>
      </TableFrame>
    )
  }

  if (models.length === 0) {
    return (
      <TableFrame label={label}>
        {header}
        <tbody>
          <tr>
            <td
              className="px-4 py-12 text-center text-sm text-[color:var(--tx3)]"
              colSpan={COLUMN_COUNT}
            >
              {emptyMessage}
            </td>
          </tr>
        </tbody>
      </TableFrame>
    )
  }

  return (
    <TableFrame label={label}>
      {header}
      <tbody>
        {models.map((model) => {
          const id = pairId(model)
          const result = testResults[id]
          return (
            <Fragment key={id}>
            <tr>
              <td className="min-w-0 py-2.5 pl-4 pr-3 align-middle">
                <div className="truncate text-sm font-medium text-[color:var(--tx)]">
                  {model.displayName}
                </div>
                <div className="truncate font-mono text-xs text-[color:var(--tx3)]">
                  {model.model}
                </div>
                <RequestShape
                  model={model}
                  onChange={onRequestShapeChange ? (shape) => onRequestShapeChange(model, shape) : undefined}
                  pending={shapePendingPair === id}
                />
              </td>
              <td className="hidden w-48 px-3 py-2.5 align-middle text-xs text-[color:var(--tx2)] md:table-cell">
                {model.providerDisplayName}
              </td>
              <td className="w-36 px-3 py-2.5 align-middle">
                {/* Nothing shows a zero: a pair nobody uses says nothing rather
                    than "0 agents", so the column reads as a list of the rows
                    that need care before a switch is flipped. A count opens its
                    agents; on a pair that is off it says they still run on it. */}
                {model.agentCount > 0 ? (
                  <button
                    className={[
                      'text-left text-xs hover:underline',
                      model.enabled ? 'text-[color:var(--lnk)]' : 'font-medium text-[color:var(--warning-text)]',
                    ].join(' ')}
                    onClick={() => onShowAgents(model)}
                    type="button"
                  >
                    {modelUsageLabel(model, (key, options) => t(key, options))}
                  </button>
                ) : null}
              </td>
              <td className="w-24 px-3 py-2.5 align-middle">
                <button
                  className="admin-button admin-button-secondary admin-button-compact"
                  disabled={testingPair !== null || Boolean(testUnavailableReason)}
                  onClick={() => onTest(model)}
                  title={testUnavailableReason}
                  type="button"
                >
                  {testingPair === id ? t('models.table.testing') : t('models.table.test')}
                </button>
              </td>
              <td className="w-28 px-3 py-2.5 align-middle">
                <Switch
                  checked={model.enabled}
                  disabled={togglePending && pendingPair === id}
                  label={t(model.enabled ? 'models.table.disableModel' : 'models.table.enableModel', { model: model.displayName })}
                  onChange={(next) => onToggle(model, next)}
                />
              </td>
            </tr>
            {/* A result gets a row of its own spanning every column. Inside the
                Model cell, a provider's verbatim refusal widened that column
                until the switch — the control this table exists for — was
                pushed out of the frame. Here it wraps instead, and the columns
                never move. */}
            {result ? (
              <tr>
                <td className="px-4 pb-2.5 pt-0" colSpan={COLUMN_COUNT}>
                  <p
                    className={[
                      'max-w-3xl break-words text-xs',
                      result.ok
                        ? 'text-[color:var(--tx2)]'
                        : 'text-[color:var(--danger-text)]',
                    ].join(' ')}
                    role="status"
                  >
                    {result.ok ? t('models.table.answeredIn', { latency: result.latencyMs }) : t('models.table.didNotAnswer')}
                    {' — '}
                    {result.message}
                  </p>
                </td>
              </tr>
            ) : null}
            </Fragment>
          )
        })}
      </tbody>
    </TableFrame>
  )
}
