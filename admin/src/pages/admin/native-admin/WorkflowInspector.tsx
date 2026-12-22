import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkflowStepRunRecord, WorkflowStepSamplesRecord } from '../../../lib/api-client'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import {
  buildWorkflowSampleTree, previewWorkflowJmespath, type WorkflowSampleTreeNode,
} from '../../../lib/workflow-designer/jmespath-preview'
import type { WorkflowCanvasNode } from '../../../lib/workflow-designer/types'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import type { useWorkflowDesignerState } from '../../workflow-designer/useWorkflowDesignerState'
import { readString, TOOL_FIELDS } from '../../../components/features/workflow-designer/WorkflowNodeConfigFields'
import { classifierFields } from './WorkflowClassifier'
import { AdminContent } from './AdminContent'
import { pick, textField } from './AdminFields'
import type { AccountFrame } from './AccountSection'

type Props = {
  frame: AccountFrame
  state: ReturnType<typeof useWorkflowDesignerState>
  node: WorkflowCanvasNode
  step?: WorkflowStepRunRecord
  samples?: WorkflowStepSamplesRecord | null
  outputs: AdminItem[]
}

export function WorkflowInspector({ frame, state, node, step, samples, outputs }: Props) {
  const { t } = useTranslation('workflows')
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const [remove, setRemove] = useState(false)
  const [json, setJson] = useState<string>()
  const [selectedSample, chooseSample] = useState('')
  const [expanded, expand] = useState<string[]>([])
  const [insertions, inserted] = useState(0)
  const { config } = node
  const patch = state.handleSelectedNodeConfigPatch
  const items: AdminItem[] = []
  const code = (id: string, label: string, value: string): AdminItem =>
    ({ id, label, value, kind: 'code', copy: common('copy'), copied: common('copied') })
  const field = (key: string, label: string, placeholder?: string, area = false, warning?: string) =>
    textField('config-' + key + '-' + (key === 'expression' ? insertions : node.sourceId), label,
      readString(config, key), next => patch({ [key]: next }), {
        verbatim: node.type === 'transform' || node.type === 'tool',
        placeholder, kind: area ? 'area' : 'field', error: !readString(config, key) ? warning : undefined,
      })
  if (remove) return <AdminContent {...frame} items={[]} sheet={{
    close: () => setRemove(false), title: t('removeStepQuestion', { name: node.label }), items: [
      { id: 'warning', kind: 'notice', tone: 'warning', label: t('removeStepBody') },
      { id: 'confirm', kind: 'button', danger: true, primary: true, label: t('removeStep'),
        run: () => state.removeNode(node.id) },
      { id: 'cancel', kind: 'button', label: common('cancel'), run: () => setRemove(false) },
    ],
  }} />
  items.push({ id: 'raw', kind: 'switchRow', label: t('advancedJson'), checked: json !== undefined, run: () => {
    if (json === undefined) setJson(JSON.stringify(config, null, 2))
    else { setJson(undefined); state.setSelectedNodeConfigError(null) }
  } })
  if (json !== undefined) {
    items.push(textField('json-' + node.id, t('advancedJson'), json, value => {
      setJson(value)
      state.handleSelectedNodeConfigChange(value)
    }, { kind: 'area', verbatim: true, limit: 100_000, error: state.selectedNodeConfigError ?? undefined }))
  } else {
    items.push(textField('name-' + node.sourceId, t('stepName'), node.label, state.handleSelectedNodeLabelChange))
    const options = state.selectedNodeSourceOptions.map(source => {
      const meta = node.type === 'trigger' ? '' : node.type === 'tool' && source.meta ? t(source.meta) : source.meta
      return { value: source.sourceId, label: [source.label, meta].filter(Boolean).join(' · ') }
    })
    if (!options.some(entry => entry.value === node.sourceId)) {
      options.unshift({ value: node.sourceId, label: node.sourceId })
    }
    if (options.length > 1) items.push(pick('source', t(node.type === 'trigger' ? 'triggerTypeLabel' : node.type),
      node.sourceId, options, state.handleSelectedNodeSourceChange))
    if (node.type === 'agent') {
      const channelId = readString(config, 'channelId')
      items.push(pick<string>('channel', t('channel'), channelId, [
        { value: '', label: t('chooseChannel') },
        ...state.channels.map(channel => ({ value: channel.id, label: channel.label })),
      ], value => patch({ channelId: value })))
      if (!channelId) items.push({ id: 'channel-required', kind: 'notice', tone: 'warning', label: t('agentNeedsChannel') })
      items.push(field('prompt', t('instruction'), t('instructionPlaceholder'), true),
        field('subject', t('subjectOptional'), t('threadSubject')))
    } else if (node.type === 'tool') {
      const fields = TOOL_FIELDS[readString(config, 'toolName') || node.sourceId] ?? []
      fields.forEach((entry, index) => items.push(field(entry.key, t(entry.labelKey),
        entry.placeholderKey ? t(entry.placeholderKey) : entry.placeholder, false,
        index ? undefined : t('sourceRequired', { label: t(entry.labelKey) }))))
    } else if (node.type === 'classifier') {
      items.push(...classifierFields(t, config, patch))
    } else if (node.type === 'trigger') {
      const trigger = t('triggerType.' + (readString(config, 'type') || node.sourceId), { defaultValue: t('trigger') })
      items.push({ id: 'intro', kind: 'notice', label: t('triggerIntro', { label: node.label, trigger }) },
        { id: 'triggers', kind: 'button', label: t('manageTriggers'), run: () => open('/admin/automations') })
    } else {
      items.push(field('expression', t('expression'), undefined, true, t('expressionRequired')),
        field('source', t('sourceContext')))
      const available = state.selectedNodeUpstreamSteps.filter(entry => samples?.steps[entry.id] !== undefined)
      const sampleId = available.find(entry => entry.id === selectedSample)?.id ?? available[0]?.id
      if (!sampleId) items.push({ id: 'samples', kind: 'notice', label: t('noSamples') })
      else {
        const sample = samples?.steps[sampleId]
        items.push(pick('samples', t('sampleData'), sampleId, available.map(entry =>
          ({ value: entry.id, label: entry.label })), chooseSample))
        const show = (entry: WorkflowSampleTreeNode) => {
          const { expression } = entry
          const active = expanded.includes(expression)
          items.push({ id: 'sample-' + expression, kind: 'row', label: t('insertExpression', { expression }),
            detail: entry.preview, run: () => { inserted(n => n + 1); patch({ expression }) } })
          if (!entry.children?.length) return
          items.push({ id: 'expand-' + expression, kind: 'button', label: t(active ? 'collapseTree' : 'expandTree'),
            run: () => expand(active ? expanded.filter(key => key !== expression) : [...expanded, expression]) })
          if (active) entry.children.forEach(show)
        }
        show(buildWorkflowSampleTree(sampleId, sample))
        const preview = previewWorkflowJmespath(readString(config, 'expression'), sample)
        if (preview.kind === 'value') items.push(code('preview', t('preview'), JSON.stringify(preview.value, null, 2)))
        if (preview.kind === 'error') items.push({ id: 'preview', kind: 'notice', tone: 'danger', label: preview.message })
      }
    }
  }
  if (step) {
    items.push({ id: 'status', kind: 'row', label: t('lastTestRun'), detail: t('stepStatus.' + step.status) })
    if (step.errorMessage) items.push({ id: 'failed', kind: 'notice', tone: 'danger', label: step.errorMessage })
    if (step.output && Object.keys(step.output).length) {
      items.push(code('output', t('output'), JSON.stringify(step.output, null, 2)))
    }
  }
  if (state.selectedNodeUpstreamSteps.length) {
    items.push({ id: 'token-help', kind: 'row', label: t('useEarlierOutput'), detail: t('tokenHelp') })
    for (const entry of state.selectedNodeUpstreamSteps) {
      items.push(code('token-' + entry.id, entry.label, '{{steps.' + entry.id + '.output}}'))
    }
  }
  items.push(...outputs, { id: 'remove', kind: 'button', danger: true, label: t('removeStep'), run: () => setRemove(true) })
  return <AdminContent {...frame} items={items} />
}
