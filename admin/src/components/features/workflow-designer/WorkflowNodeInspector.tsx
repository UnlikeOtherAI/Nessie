import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { nodeThemes } from '../../../lib/workflow-designer/constants'
import type { WorkflowCanvasNode } from '../../../lib/workflow-designer/types'
import type {
  ChannelRecord,
  WorkflowStepRunRecord,
  WorkflowStepSamplesRecord,
} from '../../../lib/api-client'
import { Icon } from '../../primitives/icons'
import { WorkflowSamplePicker } from './WorkflowSamplePicker'
import {
  readString,
  settingsInputClass,
  settingsLabelClass,
  WorkflowNodeConfigFields,
} from './WorkflowNodeConfigFields'

/**
 * A step's settings (docs/standards/workflow-designer.md → "Step settings"):
 * what it is, its name, which agent, tool or trigger kind it uses, the fields
 * its kind needs, what its last test run did, the earlier outputs it can use,
 * the raw JSON under a fold, and the way to remove it. One flat column with
 * dividers — never a box inside the panel — beside the canvas on a wide
 * screen and in a sheet on a phone; the host decides which.
 */

type NodeSourceOption = {
  label: string
  meta?: string
  sourceId: string
}

type WorkflowNodeInspectorProps = {
  channels: ChannelRecord[] | undefined
  node: WorkflowCanvasNode
  nodeSource?: NodeSourceOption
  nodeSourceOptions: NodeSourceOption[]
  configDraft: string
  configError: string | null
  stepRun?: WorkflowStepRunRecord
  stepSamples?: WorkflowStepSamplesRecord | null
  upstreamSteps: WorkflowCanvasNode[]
  onClose: () => void
  onConfigChange: (value: string) => void
  onConfigPatch: (patch: Record<string, unknown>) => void
  onLabelChange: (value: string) => void
  onRemove: () => void
  onSourceChange: (sourceId: string) => void
}

const sectionClass = 'grid gap-3 border-t border-[var(--line)] pt-4'

export const WorkflowNodeInspector = ({
  channels,
  node,
  nodeSource,
  nodeSourceOptions,
  configDraft,
  configError,
  stepRun,
  stepSamples,
  upstreamSteps,
  onClose,
  onConfigChange,
  onConfigPatch,
  onLabelChange,
  onRemove,
  onSourceChange,
}: WorkflowNodeInspectorProps) => {
  const { t } = useTranslation('workflows')
  const titleId = useId()
  const nameId = useId()
  const sourceId = useId()
  const theme = nodeThemes[node.type]
  const config = typeof node.config === 'object' && node.config ? node.config : {}
  const kind = t(node.type)
  // "safe" is the ordinary case and says nothing; restricted does.
  const detail =
    nodeSource?.meta && nodeSource.meta !== node.label && nodeSource.meta !== 'safe'
      ? node.type === 'tool' && nodeSource.meta === 'restricted'
        ? t('restricted')
        : nodeSource.meta
      : undefined
  // A choice with one option is no choice: the converter has one source.
  const offersSource = nodeSourceOptions.length > 1
    || !nodeSourceOptions.some((source) => source.sourceId === node.sourceId)
  const sourceLabel =
    node.type === 'agent'
      ? t('agent')
      : node.type === 'tool'
        ? t('tool')
        : node.type === 'transform'
          ? t('transform')
          : t('triggerTypeLabel')

  return (
    <section
      aria-labelledby={titleId}
      className="flex h-full min-h-0 flex-col bg-[var(--surface-inverse)] text-[var(--ink)]"
      data-testid="workflow-step-settings"
    >
      {/* The panel's own title row, not a screen header: a screen's is ScreenHeader. */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] py-2 pl-4 pr-2">
        <h2 className="text-sm font-semibold" id={titleId}>
          {t('stepSettings')}
        </h2>
        <button
          aria-label={t('closeStepSettings')}
          className="workflow-canvas-control inline-flex items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-inverse-2)] hover:text-[var(--ink)]"
          onClick={onClose}
          type="button"
        >
          <Icon name="x" size="md" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="grid gap-4">
          <div className="flex items-center gap-3">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
              style={{ backgroundColor: theme.badgeBackground, color: theme.border }}
            >
              <Icon name={theme.icon} size="lg" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-medium">{kind}</div>
              {detail ? <div className="truncate text-xs text-[var(--muted)]">{detail}</div> : null}
            </div>
          </div>

          <div className="grid gap-1.5">
            <label className={settingsLabelClass} htmlFor={nameId}>{t('stepName')}</label>
            <input
              className={settingsInputClass}
              id={nameId}
              onChange={(event) => onLabelChange(event.target.value)}
              value={node.label}
            />
          </div>

          {offersSource ? <div className="grid gap-1.5">
            <label className={settingsLabelClass} htmlFor={sourceId}>{sourceLabel}</label>
            <select
              className={`${settingsInputClass} admin-select`}
              id={sourceId}
              onChange={(event) => onSourceChange(event.target.value)}
              value={node.sourceId}
            >
              {nodeSourceOptions.some((source) => source.sourceId === node.sourceId) ? null : (
                <option value={node.sourceId}>{node.sourceId}</option>
              )}
              {nodeSourceOptions.map((source) => (
                <option key={source.sourceId} value={source.sourceId}>
                  {node.type === 'trigger'
                    ? t(`triggerType.${source.sourceId}`, { defaultValue: source.label })
                    : source.label}
                  {source.meta && node.type !== 'trigger' && node.type !== 'transform'
                    ? ` · ${node.type === 'tool' && ['safe', 'restricted'].includes(source.meta) ? t(source.meta) : source.meta}`
                    : ''}
                </option>
              ))}
            </select>
          </div> : null}

          <WorkflowNodeConfigFields
            channels={channels}
            config={config}
            node={node}
            onConfigPatch={onConfigPatch}
          />

          {node.type === 'transform' ? (
            <WorkflowSamplePicker
              expression={readString(config, 'expression')}
              onInsert={(inserted) => onConfigPatch({ expression: inserted })}
              samples={stepSamples}
              source={config.source}
              upstreamStepIds={upstreamSteps.map((step) => ({ id: step.id, label: step.label }))}
            />
          ) : null}

          {stepRun ? (
            <div className={sectionClass}>
              <div className={settingsLabelClass}>{t('lastTestRun')}</div>
              <div className="text-sm">
                {t(`stepStatus.${stepRun.status}`, { defaultValue: stepRun.status })}
              </div>
              {stepRun.errorMessage ? (
                <div className="text-xs text-[var(--danger-text)]">{stepRun.errorMessage}</div>
              ) : null}
              {stepRun.output && Object.keys(stepRun.output).length > 0 ? (
                <details>
                  <summary className={`cursor-pointer select-none ${settingsLabelClass}`}>
                    {t('output')}
                  </summary>
                  <pre className="mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border border-[var(--line)] bg-[var(--surface-inverse-2)] p-2 text-[11px] leading-4">
                    {JSON.stringify(stepRun.output, null, 2)}
                  </pre>
                </details>
              ) : null}
            </div>
          ) : null}

          {upstreamSteps.length > 0 ? (
            <div className={sectionClass}>
              <div className={settingsLabelClass}>{t('useEarlierOutput')}</div>
              <div className="grid gap-1 text-xs text-[var(--muted)]">
                {upstreamSteps.map((step) => (
                  <div className="truncate" key={step.id}>
                    {step.label}:{' '}
                    <code className="text-[11px] text-[var(--ink)]">{`{{steps.${step.id}.output}}`}</code>
                  </div>
                ))}
                <div className="mt-1">{t('tokenHelp')}</div>
              </div>
            </div>
          ) : null}

          <details className={sectionClass}>
            <summary className={`cursor-pointer select-none ${settingsLabelClass} hover:text-[var(--ink)]`}>
              {t('advancedJson')}
            </summary>
            <textarea
              className={`${settingsInputClass} min-h-48 resize-y font-mono text-xs`}
              onChange={(event) => onConfigChange(event.target.value)}
              spellCheck={false}
              value={configDraft}
            />
            {/* Recomputes on every keystroke — no `role="alert"`, which is for
                submit-time errors; a live per-character validator announcing
                itself would just chatter. */}
            {configError ? (
              <div className="text-xs text-[var(--danger-text)]">{configError}</div>
            ) : null}
          </details>
        </div>
      </div>

      <footer className="border-t border-[var(--line)] px-4 py-3">
        <button
          className="inline-flex h-9 items-center gap-2 rounded-md px-2.5 text-sm font-medium text-[var(--danger)] hover:bg-[var(--surface-inverse-2)]"
          onClick={onRemove}
          type="button"
        >
          <Icon name="trash" size="sm" />
          {t('removeStep')}
        </button>
      </footer>
    </section>
  )
}
