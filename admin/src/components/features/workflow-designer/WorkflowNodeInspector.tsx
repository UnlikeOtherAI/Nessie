import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import {
  nodeThemes,
  sectionLabelClass,
  WORKFLOW_TRIGGER_TYPE_LABELS,
} from '../../../lib/workflow-designer/constants'
import type { WorkflowCanvasNode } from '../../../lib/workflow-designer/types'
import type {
  ChannelRecord,
  WorkflowStepRunRecord,
  WorkflowStepSamplesRecord,
} from '../../../lib/api-client'
import { Notice } from '../../primitives/Notice'
import { WorkflowSamplePicker } from './WorkflowSamplePicker'

/**
 * Node inspector. Known node types edit through structured fields (channel
 * picker, prompt, tool arguments); the raw JSON stays available under
 * an "Advanced" disclosure for binding expressions and unusual keys.
 * Configuration the runtime will reject (agent step without a channel, tool
 * step without its main argument) is flagged inline while designing, not
 * discovered when the run fails.
 */

type NodeSourceOption = {
  label: string
  meta?: string
  sourceId: string
}

type WorkflowNodeInspectorProps = {
  channels: ChannelRecord[]
  selectedNode?: WorkflowCanvasNode
  selectedNodeSource?: NodeSourceOption
  selectedNodeSourceOptions: NodeSourceOption[]
  selectedNodeConfigDraft: string
  selectedNodeConfigError: string | null
  selectedNodeStepRun?: WorkflowStepRunRecord
  selectedNodeStepSamples?: WorkflowStepSamplesRecord | null
  selectedNodeUpstreamSteps: WorkflowCanvasNode[]
  onLabelChange: (value: string) => void
  onSourceChange: (sourceId: string) => void
  onConfigChange: (value: string) => void
  onConfigPatch: (patch: Record<string, unknown>) => void
}

const fieldLabelClass =
  'text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--tx3)]'

const inspectorInputClass =
  'w-full rounded-lg border border-[var(--line)] bg-[var(--surface-inverse)] px-2.5 py-1.5 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]'

const readString = (config: Record<string, unknown>, key: string): string => {
  const value = config[key]
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value)
}

/** Primary argument fields per workflow tool, mirroring the worker runtime. */
const TOOL_FIELDS: Record<string, Array<{ key: string; label: string; placeholder: string }>> = {
  change_detect: [
    { key: 'key', label: 'State key', placeholder: 'e.g. last-price' },
    { key: 'value', label: 'Value to compare', placeholder: '{{steps.<id>.output.result}}' },
  ],
  state_get: [{ key: 'key', label: 'State key', placeholder: 'e.g. last-price' }],
  state_put: [
    { key: 'key', label: 'State key', placeholder: 'e.g. last-price' },
    { key: 'value', label: 'Value', placeholder: '{{steps.<id>.output.result}}' },
  ],
  web_fetch: [{ key: 'url', label: 'URL', placeholder: 'https://…' }],
  web_search: [{ key: 'query', label: 'Search query', placeholder: 'what to search for' }],
}

const TextField = ({
  label,
  multiline = false,
  onChange,
  placeholder,
  value,
}: {
  label: string
  multiline?: boolean
  onChange: (value: string) => void
  placeholder?: string
  value: string
}) => (
  <label className="grid gap-1.5">
    <span className={fieldLabelClass}>{label}</span>
    {multiline ? (
      <textarea
        className={`${inspectorInputClass} min-h-24 resize-y`}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        value={value}
      />
    ) : (
      <input
        className={inspectorInputClass}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        value={value}
      />
    )}
  </label>
)

const NodeConfigFields = ({
  channels,
  config,
  node,
  onConfigPatch,
}: {
  channels: ChannelRecord[]
  config: Record<string, unknown>
  node: WorkflowCanvasNode
  onConfigPatch: (patch: Record<string, unknown>) => void
}) => {
  const { t } = useTranslation('workflows')
  if (node.type === 'agent') {
    const channelId = readString(config, 'channelId')
    return (
      <div className="grid gap-3">
        <label className="grid gap-1.5">
          <span className={fieldLabelClass}>{t('channel')}</span>
          <select
            className={inspectorInputClass}
            onChange={(event) => onConfigPatch({ channelId: event.target.value })}
            value={channelId}
          >
            <option value="">{t('chooseChannel')}</option>
            {channels.map((channel) => (
              <option key={channel.id} value={channel.id}>
                {channel.label}
              </option>
            ))}
          </select>
        </label>
        {!channelId ? (
          <Notice size="sm" tone="warning">
            {t('agentNeedsChannel')}
          </Notice>
        ) : null}
        <TextField
          label={t('instruction')}
          multiline
          onChange={(value) => onConfigPatch({ prompt: value })}
          placeholder={t('instructionPlaceholder')}
          value={readString(config, 'prompt')}
        />
        <TextField
          label={t('subjectOptional')}
          onChange={(value) => onConfigPatch({ subject: value })}
          placeholder={t('threadSubject')}
          value={readString(config, 'subject')}
        />
      </div>
    )
  }

  if (node.type === 'tool') {
    const toolName = readString(config, 'toolName') || node.sourceId
    const fields = TOOL_FIELDS[toolName] ?? []
    const primaryField = fields[0]
    const missingPrimary =
      primaryField !== undefined && !readString(config, primaryField.key)
    return (
      <div className="grid gap-3">
        {fields.map((field) => (
          <TextField
            key={field.key}
            label={t(field.label === 'State key' ? 'stateKey' : field.label === 'Value to compare' ? 'valueCompare' : field.label === 'Search query' ? 'searchQuery' : field.label === 'Value' ? 'value' : field.label === 'URL' ? 'url' : field.label)}
            onChange={(value) => onConfigPatch({ [field.key]: value })}
            placeholder={field.placeholder === 'what to search for' ? t('searchPlaceholder') : field.placeholder === 'e.g. last-price' ? t('exampleLastPrice') : field.placeholder}
            value={readString(config, field.key)}
          />
        ))}
        {missingPrimary && primaryField ? (
          <Notice size="sm" tone="warning">
            {t('sourceRequired', { label: t(primaryField.label === 'State key' ? 'stateKey' : primaryField.label === 'Search query' ? 'searchQuery' : primaryField.label === 'Value' ? 'value' : primaryField.label === 'URL' ? 'url' : primaryField.label) })}
          </Notice>
        ) : null}
      </div>
    )
  }

  if (node.type === 'transform') {
    // W17: expression + optional source. The sample picker below renders
    // the upstream tree and live preview — the §5 shape awareness.
    const missingExpression = !readString(config, 'expression')
    return (
      <div className="grid gap-3">
        <TextField
          label={t('expression')}
          multiline
          onChange={(value) => onConfigPatch({ expression: value })}
          placeholder="steps.fetch.output.result.items[].{name: title}"
          value={readString(config, 'expression')}
        />
        <TextField
          label={t('sourceContext')}
          onChange={(value) => onConfigPatch({ source: value })}
          placeholder="{{steps.<id>.output}}"
          value={readString(config, 'source')}
        />
        {missingExpression ? (
          <Notice size="sm" tone="warning">
            {t('expressionRequired')}
          </Notice>
        ) : null}
      </div>
    )
  }

  // W13: the canvas trigger node is an entry marker only. Cron, timezone
  // and interval config typed here NEVER became a real schedule — the
  // Triggers page is the one trigger authoring surface, so the inspector
  // points there instead of collecting config it would silently drop.
  const triggerType = readString(config, 'type') || node.sourceId
  const triggerLabel =
    WORKFLOW_TRIGGER_TYPE_LABELS[
      triggerType as keyof typeof WORKFLOW_TRIGGER_TYPE_LABELS
    ] ?? t('trigger')
  return (
    <div className="grid gap-3 text-xs leading-5 text-[var(--muted)]">
      <p>
        {t('triggerIntro', { label: node.label, trigger: t(`triggerType.${triggerType}`, { defaultValue: triggerLabel.toLowerCase() }) })}
      </p>
      <Link
        className="inline-flex items-center gap-1.5 text-[var(--accent)] hover:underline"
        to="/agents/triggers"
      >
        {t('manageTriggers')}
      </Link>
    </div>
  )
}

export const WorkflowNodeInspector = ({
  channels,
  selectedNode,
  selectedNodeSource,
  selectedNodeSourceOptions,
  selectedNodeConfigDraft,
  selectedNodeConfigError,
  selectedNodeStepRun,
  selectedNodeStepSamples,
  selectedNodeUpstreamSteps,
  onLabelChange,
  onSourceChange,
  onConfigChange,
  onConfigPatch,
}: WorkflowNodeInspectorProps) => {
  const { t } = useTranslation('workflows')
  const config =
    selectedNode && typeof selectedNode.config === 'object' && selectedNode.config
      ? (selectedNode.config as Record<string, unknown>)
      : {}

  return (
    <aside className="hidden w-[352px] shrink-0 border-l border-[var(--line)] bg-[var(--surface-inverse)] lg:flex lg:flex-col">
      <div className="border-b border-[var(--line)] px-4 py-3">
        <div className={sectionLabelClass}>{t('nodeInspector')}</div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {selectedNode ? (
          <div className="grid gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-base font-semibold text-[var(--ink)]">
                  {selectedNode.label}
                </div>
                {selectedNodeSource?.meta ? (
                  <div className="mt-0.5 text-xs text-[var(--muted)]">
                    {selectedNodeSource.meta}
                  </div>
                ) : null}
              </div>
              <span
                className="rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em]"
                style={{
                  backgroundColor: nodeThemes[selectedNode.type].badgeBackground,
                  color: nodeThemes[selectedNode.type].border,
                }}
              >
                {t(selectedNode.type)}
              </span>
            </div>

            <label className="grid gap-1.5">
              <span className={fieldLabelClass}>{t('label')}</span>
              <input
                className={inspectorInputClass}
                onChange={(event) => onLabelChange(event.target.value)}
                value={selectedNode.label}
              />
            </label>

            <label className="grid gap-1.5">
              <span className={fieldLabelClass}>
                {selectedNode.type === 'agent'
                  ? t('agent')
                  : selectedNode.type === 'tool'
                    ? t('tool')
                    : selectedNode.type === 'transform'
                      ? t('transform')
                      : t('triggerTypeLabel')}
              </span>
              <select
                className={inspectorInputClass}
                onChange={(event) => onSourceChange(event.target.value)}
                value={selectedNode.sourceId}
              >
                {selectedNodeSourceOptions.some(
                  (source) => source.sourceId === selectedNode.sourceId,
                ) ? null : (
                  <option value={selectedNode.sourceId}>
                    {selectedNode.sourceId}
                  </option>
                )}
                {selectedNodeSourceOptions.map((source) => (
                  <option key={source.sourceId} value={source.sourceId}>
                    {selectedNode.type === 'trigger' ? t(`triggerType.${source.sourceId}`, { defaultValue: source.label }) : source.label}
                    {source.meta ? ` · ${selectedNode.type === 'tool' && ['safe', 'restricted'].includes(source.meta) ? t(source.meta) : source.meta}` : ''}
                  </option>
                ))}
              </select>
            </label>

            <NodeConfigFields
              channels={channels}
              config={config}
              node={selectedNode}
              onConfigPatch={onConfigPatch}
            />

            {selectedNode.type === 'transform' ? (
              <WorkflowSamplePicker
                expression={readString(config, 'expression')}
                onInsert={(inserted) => onConfigPatch({ expression: inserted })}
                samples={selectedNodeStepSamples}
                upstreamStepIds={selectedNodeUpstreamSteps.map((step) => ({
                  id: step.id,
                  label: step.label,
                }))}
              />
            ) : null}

            {selectedNodeStepRun ? (
              <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-inverse)] px-3 py-2.5">
                <div className={fieldLabelClass}>{t('lastTestRun')}</div>
                <div className="mt-1.5 text-sm text-[var(--ink)]">
                  {t(`stepStatus.${selectedNodeStepRun.status}`, { defaultValue: selectedNodeStepRun.status })}
                </div>
                {selectedNodeStepRun.errorMessage ? (
                  <div className="mt-1 text-xs text-[var(--danger-text)]">
                    {selectedNodeStepRun.errorMessage}
                  </div>
                ) : null}
                {selectedNodeStepRun.output &&
                Object.keys(selectedNodeStepRun.output).length > 0 ? (
                  <details className="mt-2">
                    <summary
                      className={`cursor-pointer select-none ${fieldLabelClass}`}
                    >
                      {t('output')}
                    </summary>
                    <pre className="mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border border-[var(--line)] bg-[var(--surface-inverse-2)] p-2 text-[11px] leading-4 text-[var(--ink)]">
                      {JSON.stringify(selectedNodeStepRun.output, null, 2)}
                    </pre>
                  </details>
                ) : null}
              </div>
            ) : null}

            {selectedNodeUpstreamSteps.length > 0 ? (
              <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-inverse)] px-3 py-2.5">
                <div className={fieldLabelClass}>{t('useEarlierOutput')}</div>
                <div className="mt-1.5 grid gap-1 text-xs text-[var(--muted)]">
                  {selectedNodeUpstreamSteps.map((step) => (
                    <div className="truncate" key={step.id}>
                      {step.label}:{' '}
                      <code className="text-[11px]">{`{{steps.${step.id}.output}}`}</code>
                    </div>
                  ))}
                  <div className="mt-1">
                    {t('tokenHelp')}
                  </div>
                </div>
              </div>
            ) : null}

            <details>
              <summary
                className={`cursor-pointer select-none ${fieldLabelClass} hover:text-[var(--ink)]`}
              >
                {t('advancedJson')}
              </summary>
              <textarea
                className={`${inspectorInputClass} mt-2 min-h-48 resize-y font-mono text-xs`}
                onChange={(event) => onConfigChange(event.target.value)}
                spellCheck={false}
                value={selectedNodeConfigDraft}
              />
              {/* Recomputes on every keystroke (`handleSelectedNodeConfigChange`) —
                  no `role="alert"`, which is for submit-time errors; a live
                  per-character validator announcing itself would just chatter. */}
              {selectedNodeConfigError ? (
                <div className="mt-1 text-xs text-[var(--danger-text)]">
                  {selectedNodeConfigError}
                </div>
              ) : null}
            </details>
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-[var(--line)] px-5 py-6 text-center text-sm text-[var(--muted)]">
            {t('selectNode')}
          </div>
        )}
      </div>
    </aside>
  )
}
