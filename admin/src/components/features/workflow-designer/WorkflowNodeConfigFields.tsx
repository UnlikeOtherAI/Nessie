import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { WORKFLOW_TRIGGER_TYPE_LABELS } from '../../../lib/workflow-designer/constants'
import { postableMessageChannels } from '../../../lib/workflow-designer/message-channels'
import type { WorkflowCanvasNode } from '../../../lib/workflow-designer/types'
import type { ChannelRecord } from '../../../lib/api-client'
import { Notice } from '../../primitives/Notice'
import { WorkflowClassifierFields } from './WorkflowClassifierFields'

/**
 * The fields a step's kind needs: a channel, an instruction and a task name for
 * an agent; a channel and the text for Message Send; the tool's own arguments
 * for any other tool; an expression and a source
 * for a transform; the question and its outcomes for a classifier; and, for
 * a trigger, the sentence that says the real schedule lives elsewhere. Configuration the runtime will reject is flagged
 * while designing, not discovered when the run fails.
 *
 * The step settings sit on the designer's light whiteboard surface
 * (`--surface-inverse`, as `WorkflowSamplePicker` does), which stays light in
 * dark themes by design — so the labels and controls here take that surface's
 * own ink tokens rather than the app's.
 */

export const settingsLabelClass =
  'text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--muted)]'

export const settingsInputClass =
  'w-full rounded-lg border border-[var(--line)] bg-[var(--surface-inverse)] px-2.5 py-1.5 text-sm '
  + 'text-[var(--ink)] outline-none focus:border-[var(--accent)]'

export const readString = (config: Record<string, unknown>, key: string): string => {
  const value = config[key]
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value)
}

/** Primary argument fields per workflow tool, mirroring the worker runtime. */
type ToolField = { key: string; labelKey: string; placeholder?: string; placeholderKey?: string }
export const TOOL_FIELDS: Record<string, ToolField[]> = {
  change_detect: [
    { key: 'key', labelKey: 'stateKey', placeholderKey: 'exampleLastPrice' },
    { key: 'value', labelKey: 'valueCompare', placeholder: '{{steps.<id>.output.result}}' },
  ],
  state_get: [{ key: 'key', labelKey: 'stateKey', placeholderKey: 'exampleLastPrice' }],
  state_put: [
    { key: 'key', labelKey: 'stateKey', placeholderKey: 'exampleLastPrice' },
    { key: 'value', labelKey: 'value', placeholder: '{{steps.<id>.output.result}}' },
  ],
  web_fetch: [{ key: 'url', labelKey: 'url', placeholder: 'https://…' }],
  web_search: [{ key: 'query', labelKey: 'searchQuery', placeholderKey: 'searchPlaceholder' }],
}

export const SettingsTextField = ({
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
    <span className={settingsLabelClass}>{label}</span>
    {multiline ? (
      <textarea
        className={`${settingsInputClass} min-h-24 resize-y`}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        value={value}
      />
    ) : (
      <input
        className={settingsInputClass}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        value={value}
      />
    )}
  </label>
)

/**
 * The room a step works in, with the warning its kind gives while none is chosen.
 * A saved room that is no longer offered stays the shown value, with what is wrong
 * with it, so it can be seen and changed. `channels` is absent while they load.
 */
const SettingsChannelField = ({
  channels,
  missing,
  offered,
  onChange,
  value,
}: {
  channels: ChannelRecord[] | undefined
  missing: string
  offered: ChannelRecord[]
  onChange: (channelId: string) => void
  value: string
}) => {
  const { t } = useTranslation('workflows')
  const stale = value && channels && !offered.some((channel) => channel.id === value)
  const staleChannel = stale ? channels.find((channel) => channel.id === value) : undefined
  return (
    <>
      <label className="grid gap-1.5">
        <span className={settingsLabelClass}>{t('channel')}</span>
        <select
          className={`${settingsInputClass} admin-select`}
          onChange={(event) => onChange(event.target.value)}
          value={value}
        >
          <option value="">{t('chooseChannel')}</option>
          {stale ? (
            <option disabled value={value}>
              {staleChannel?.label ?? t('unavailableChannel')}
            </option>
          ) : null}
          {offered.map((channel) => (
            <option key={channel.id} value={channel.id}>
              {channel.label}
            </option>
          ))}
        </select>
      </label>
      {!value || stale ? (
        <Notice size="sm" tone="warning">
          {!value ? missing : staleChannel ? t('channelNotPostable') : t('channelUnavailable')}
        </Notice>
      ) : null}
    </>
  )
}

export const WorkflowNodeConfigFields = ({
  channels,
  config,
  node,
  onConfigPatch,
}: {
  channels: ChannelRecord[] | undefined
  config: Record<string, unknown>
  node: WorkflowCanvasNode
  onConfigPatch: (patch: Record<string, unknown>) => void
}) => {
  const { t } = useTranslation('workflows')
  if (node.type === 'agent') {
    return (
      <div className="grid gap-3">
        <SettingsChannelField
          channels={channels}
          missing={t('agentNeedsChannel')}
          offered={channels ?? []}
          onChange={(channelId) => onConfigPatch({ channelId })}
          value={readString(config, 'channelId')}
        />
        <SettingsTextField
          label={t('instruction')}
          multiline
          onChange={(value) => onConfigPatch({ prompt: value })}
          placeholder={t('instructionPlaceholder')}
          value={readString(config, 'prompt')}
        />
        <SettingsTextField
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
    if (toolName === 'message_send') {
      const body = readString(config, 'body')
      return (
        <div className="grid gap-3">
          <SettingsChannelField
            channels={channels}
            missing={t('messageNeedsChannel')}
            offered={postableMessageChannels(channels ?? [])}
            onChange={(channelId) => onConfigPatch({ channelId })}
            value={readString(config, 'channelId')}
          />
          <SettingsTextField
            label={t('messageBody')}
            multiline
            onChange={(value) => onConfigPatch({ body: value })}
            placeholder={t('messagePlaceholder')}
            value={body}
          />
          {!body ? (
            <Notice size="sm" tone="warning">
              {t('sourceRequired', { label: t('messageBody') })}
            </Notice>
          ) : null}
        </div>
      )
    }
    const fields = TOOL_FIELDS[toolName] ?? []
    const primaryField = fields[0]
    const missingPrimary =
      primaryField !== undefined && !readString(config, primaryField.key)
    return (
      <div className="grid gap-3">
        {fields.map((field) => (
          <SettingsTextField
            key={field.key}
            label={t(field.labelKey)}
            onChange={(value) => onConfigPatch({ [field.key]: value })}
            placeholder={field.placeholderKey ? t(field.placeholderKey) : field.placeholder}
            value={readString(config, field.key)}
          />
        ))}
        {missingPrimary && primaryField ? (
          <Notice size="sm" tone="warning">
            {t('sourceRequired', { label: t(primaryField.labelKey) })}
          </Notice>
        ) : null}
      </div>
    )
  }

  if (node.type === 'classifier') {
    return <WorkflowClassifierFields config={config} onConfigPatch={onConfigPatch} />
  }

  if (node.type === 'transform') {
    // W17: expression + optional source. The sample picker below renders
    // the upstream tree and live preview — the §5 shape awareness.
    const missingExpression = !readString(config, 'expression')
    return (
      <div className="grid gap-3">
        <SettingsTextField
          label={t('expression')}
          multiline
          onChange={(value) => onConfigPatch({ expression: value })}
          placeholder="steps.fetch.output.result.items[].{name: title}"
          value={readString(config, 'expression')}
        />
        <SettingsTextField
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
  // Schedules and triggers page is the one trigger authoring surface, so the inspector
  // points there instead of collecting config it would silently drop.
  const triggerType = readString(config, 'type') || node.sourceId
  const triggerLabel =
    WORKFLOW_TRIGGER_TYPE_LABELS[
      triggerType as keyof typeof WORKFLOW_TRIGGER_TYPE_LABELS
    ] ?? t('trigger')
  return (
    <div className="grid gap-3 text-xs leading-5 text-[var(--muted)]">
      <p>
        {t('triggerIntro', {
          label: node.label,
          trigger: t(`triggerType.${triggerType}`, { defaultValue: triggerLabel.toLowerCase() }),
        })}
      </p>
      <Link
        className="inline-flex items-center gap-1.5 text-[var(--accent)] hover:underline"
        to="/admin/automations"
      >
        {t('manageTriggers')}
      </Link>
    </div>
  )
}
