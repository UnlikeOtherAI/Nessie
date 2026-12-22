import type { TaskSetSource } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useKnowledgePage } from '../../../facades/knowledge/hooks'
import type { AdminItem, AdminPublisher, AdminScreen, FormValues } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { documentSource, taskSetFormats } from '../../../components/features/task-sets/document-source'
import { taskSetDocumentPath } from '../../../components/features/task-sets/presentation'
import { useTaskSetForm, type FormDraft, type TaskSetFormProps } from '../../../components/features/task-sets/useTaskSetForm'
import { AdminContent, useAdminList } from './AdminContent'
import { useDocumentFields } from './useDocumentFields'

type Props = AdminPublisher & AdminScreen & { form: TaskSetFormProps; close?: () => void }
type Model = ReturnType<typeof useTaskSetForm>
type Apply = (value: string, draft: FormDraft) => Partial<FormDraft>
type Form = {
  fields: AdminItem[]
  field: (id: string, label: string, value: string, apply: Apply, options?: {
    required?: boolean; detail?: string; area?: boolean; limit?: number; disabled?: boolean; placeholder?: string
  }) => void
  error: (key: string) => void
  read: (values: FormValues, initial?: FormDraft) => FormDraft
}

function batchFields({ draft, type, errorFor }: Model): Form {
  const fields: AdminItem[] = []
  const updates = new Map<string, Apply>()
  return {
    fields,
    field: (id, label, value, apply, { area, ...options } = {}) => {
      if (!options.disabled) updates.set(id, apply)
      fields.push({ id, kind: area ? 'area' : 'field', form: 'batch', label, value, ...options, error: errorFor(id),
        run: options.disabled ? undefined : (values: FormValues) => type(apply(values[id]!, draft)) })
    },
    error: key => {
      const message = errorFor(key)
      if (message) fields.push({ id: key + '-error', kind: 'notice', label: message, tone: 'danger' })
    },
    read: (values, initial = draft) => {
      let next = initial
      for (const [id, apply] of updates) next = { ...next, ...apply(values[id]!, next) }
      return next
    },
  }
}

export function BatchForm({ form, close, ...screen }: Props) {
  const model = useTaskSetForm(form)
  const { t, draft, processors, selected, patch } = model
  const { state } = useAdminList()
  const navigate = useOpenRoute()
  const fields = batchFields(model)
  const { fields: items, field, error } = fields
  field('name', t('form.name'), draft.name, name => ({ name }), { required: true, limit: 200 })
  field('objective', t('form.objective'), draft.objective, objective => ({ objective }),
    { required: true, area: true, limit: 32000 })
  field('instructions', t('form.instructions'), draft.instructions, instructions => ({ instructions }),
    { detail: t('form.instructionsHelp'), area: true, limit: 32000 })
  const pending = state(processors, t('form.processorsError'), 'processors-')
  if (pending) items.push(...pending)
  else {
    const options = processors.data ?? []
    const allowed = options.filter(row => !row.setupUrl || row.localInferenceBindingId)
    const current = selected ? allowed.indexOf(selected) : -1
    items.push({ id: 'processor', kind: 'select', label: t('form.processorModel'),
      selected: current < 0 ? 'none' : String(current), choices: [
        { id: 'none', label: t('form.chooseProcessor'), run: () => patch({ processor: { provider: '', model: '' } }) },
        ...allowed.map((row, index) => ({ id: String(index),
          label: [row.label, row.resourceLabel, !row.available && t('form.unavailable')].filter(Boolean).join(' · '),
          run: () => patch({ processor: { provider: row.provider, model: row.model,
            modelSubscriptionId: row.modelSubscriptionId, localInferenceBindingId: row.localInferenceBindingId } }) })),
      ] },
    { id: 'processor-help', kind: 'notice', label: [t('form.processorHelp'), selected?.reason].filter(Boolean).join('\n') })
    if (options.some(row => row.source === 'local' && row.setupUrl)) items.push({ id: 'setup', kind: 'row',
      label: t('form.localSetup'), run: () => void navigate('/admin/computers') })
  }
  error('processor')
  items.push({ id: 'search', kind: 'select', label: t('form.researchTools'), selected: draft.search ?? 'none',
    choices: [
      { id: 'none', label: t('form.noResearch'), run: () => patch({ search: 'none' }) },
      { id: 'processor', label: t('form.configuredSearch'), run: () => patch({ search: 'processor' }) },
    ] })
  for (const key of ['maxParallelRequests', 'maxAttempts'] as const) {
    const parallel = key === 'maxParallelRequests'
    items.push({ id: key, kind: 'select', label: t(parallel ? 'form.parallel' : 'form.maxAttempts'),
      selected: String(draft[key] ?? (parallel ? 1 : 3)),
      choices: Array.from({ length: parallel ? 32 : 10 }, (_, i) => ({
        id: String(i + 1), label: String(i + 1), run: () => patch({ [key]: i + 1 }),
      })) }, { id: key + '-hint', kind: 'notice', label: t(parallel ? 'form.parallelHelp' : 'form.maxAttemptsHelp') })
    error(key)
  }
  useBatchSource(model, fields, !!form.sourceLocked)
  const { output } = draft
  items.push({ id: 'output', kind: 'select', label: t('output.saveAs'), selected: output.kind,
    choices: [
      { id: 'journal', label: t('output.journal'), run: () => patch({ output: { kind: 'journal' } }) },
      { id: 'documents', label: t('output.documents'),
        run: () => patch({ output: { kind: 'documents', spaceId: '', format: 'text' } }) },
      { id: 'spreadsheet', label: t('output.spreadsheet'),
        run: () => patch({ output: { kind: 'spreadsheet', spaceId: '', fields: {} } }) },
    ] })
  const props = { ...screen, close, model, fields }
  return output.kind === 'journal' ? <Finish {...props} /> : <OutputFolder {...props} />
}

function useBatchSource({ draft, t, patch }: Model, { fields, field, error }: Form, disabled: boolean) {
  const open = useOpenRoute()
  const { source } = draft
  const query = useKnowledgePage(source?.pageId)
  const current = query.data?.id === source?.pageId ? query.data : undefined
  const picker = useDocumentFields({ mode: 'file', label: t('source.inputFile'), disabled,
    selectedId: source?.pageId, selectedSpaceId: current?.spaceId, onSelect: ({ page }) => {
      const next = page && documentSource(page)
      if (next) patch({ source: next })
    } })
  fields.push({ id: 'source', kind: 'row', label: t('form.input'), detail: t('source.intro') })
  if (disabled) fields.push({ id: 'locked', kind: 'notice', label: t('form.sourceLocked') })
  fields.push(...picker)
  if (source) {
    fields.push({ id: 'open-source', kind: 'row', label: current?.title ?? t('source.openInput'),
      run: () => void open(taskSetDocumentPath(source.pageId)) })
    if (!disabled) fields.push({ id: 'manual', kind: 'button', label: t('source.manual'), run: () => patch({ source: null }) },
      { id: 'format', kind: 'select', label: t('source.format'), selected: source.format,
        choices: taskSetFormats.map(format => ({ id: format, label: format.toUpperCase(),
          run: () => patch({ source: { ...source, format } }) })) })
    else fields.push({ id: 'format', kind: 'row', label: t('source.format'), detail: source.format.toUpperCase() })
    const selection = (key: keyof TaskSetSource['selection'], label: string, detail?: string, numeric = false) => {
      field('source-' + key, label, String(source.selection[key] ?? ''), (value, next) => ({
        source: { ...next.source!, selection: { ...next.source!.selection,
          [key]: value ? numeric ? Number(value) : value : undefined } },
      }), { disabled, detail, required: key === 'table' })
    }
    if (source.format === 'xlsx') selection('sheet', t('source.worksheet'), t('source.worksheetHelp'))
    if (source.format === 'sqlite') selection('table', t('source.table'))
    if (source.format === 'json') selection('recordPath', t('source.recordPath'), t('source.recordPathHelp'))
    if (['csv', 'tsv', 'xlsx'].includes(source.format)) selection('headerRow', t('source.headerRow'),
      t('source.headerHelp'), true)
    selection('firstRow', t('source.firstRow'), t('source.firstHelp'), true)
    selection('lastRow', t('source.lastRow'), t('source.lastHelp'), true)
    selection('keyField', t('source.keyField'), t('source.keyHelp'))
    field('mapping', t('source.inputFields'), draft.sourceFieldsText, sourceFieldsText => ({ sourceFieldsText }),
      { detail: t('source.fieldsHelp'), disabled, area: true })
  } else if (!disabled) fields.push({ id: 'upload', kind: 'row', label: t('source.upload'),
    run: () => void open('/knowledge-base') })
  error('source')
}

type FinishProps = Omit<Props, 'form'> & { model: Model; fields: Form }

function OutputFolder(props: FinishProps) {
  const { draft: { output }, t, patch } = props.model
  const target = output.kind === 'journal' ? undefined : output
  const picker = useDocumentFields({ mode: 'folder', label: t('output.folder'),
    selectedId: target?.parentId, selectedSpaceId: target?.spaceId,
    onSelect: ({ spaceId, page }) => { if (target) patch({ output: { ...target, spaceId, parentId: page?.id } }) } })
  return <Finish {...props} picker={picker} />
}

function Finish({ model, fields, close, picker, ...screen }: FinishProps & { picker?: AdminItem[] }) {
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const { draft, patch, t, agents, channels, writes, submit, create, saveError, refusal } = model
  const { output, receiver, source } = draft
  const rest = batchFields(model)
  const { fields: items, field, error: problem } = rest
  items.push(...fields.fields, ...(picker ?? []))
  if (output.kind === 'documents') items.push({ id: 'output-format', kind: 'select', label: t('output.format'),
    selected: output.format, choices: (['text', 'jsonl'] as const).map(format => ({ id: format, label: t(`output.${format}`),
      run: () => patch({ output: { ...output, format } }) })) })
  if (output.kind === 'spreadsheet') {
    const enabled = output.appendToSource || source?.format === 'xlsx' && source.selection.sheet && source.selection.headerRow
    items.push({ id: 'append', kind: 'switchRow', checked: !!output.appendToSource, label: t('output.originalColumns'),
      detail: t('output.originalHelp'), run: enabled ? () => patch({ output: { ...output, appendToSource: !output.appendToSource } }) : undefined })
    field('columns', t('output.resultColumns'), draft.resultColumnsText, resultColumnsText => ({ resultColumnsText }),
      { area: true, detail: t('output.columnsHelp') })
  }
  problem('output')
  items.push({ id: 'receiver', kind: 'row', label: t('form.receiverOptional'), detail: t('form.receiverHelp') })
  const agentState = state(agents, t('form.agentsError'), 'agents-')
  if (agentState) items.push(...agentState)
  else items.push({ id: 'agent', kind: 'select', label: t('form.receiverAgent'), selected: receiver?.agentId ?? 'none',
    choices: [
      { id: 'none', label: t('form.noReceiver'), run: () => patch({ receiver: null }) },
      ...(agents.data ?? []).map(agent => ({ id: agent.id, label: agent.name + ' · ' + agent.id.slice(0, 8),
        run: () => patch({ receiver: { agentId: agent.id, channelId: receiver?.channelId ?? '',
          instructions: receiver?.instructions ?? '' } }) })),
    ] })
  if (receiver) {
    const pending = state(channels, t('form.conversationsError'), 'channels-')
    if (pending) items.push(...pending)
    else items.push({ id: 'channel', kind: 'select', label: t('form.receiverConversation'),
      selected: receiver.channelId || 'none', choices: [
        { id: 'none', label: t('form.chooseConversation'), run: () => patch({ receiver: { ...receiver, channelId: '' } }) },
        ...(channels.data ?? []).map(channel => ({ id: channel.id, label: channel.label,
          run: () => patch({ receiver: { ...receiver, channelId: channel.id } }) })),
      ] })
    field('receiver-notes', t('form.receiverInstructions'), receiver.instructions,
      instructions => ({ receiver: { ...receiver, instructions } }), { required: true, area: true, limit: 32000 })
  }
  problem('receiver')
  if (close) {
    const dismiss = () => { writes.flush(); close() }
    if (writes.state === 'failed') items.push(
      { id: 'error', kind: 'notice', label: refusal?.formError ?? common('autosave.failed'), tone: 'danger' },
      { id: 'retry', kind: 'button', label: common('autosave.retry'), run: writes.retry })
    else if (writes.state === 'saved' || writes.state === 'saving') {
      items.push({ id: 'progress', kind: 'notice', label: common(`autosave.${writes.state}`) })
    }
    items.push({ id: 'done', kind: 'button', label: common('close'), run: dismiss })
    return <AdminContent {...screen} sheet={{ title: t('detail.edit'), items, close: dismiss }} />
  }
  const failure = submit.formError ?? saveError
  if (failure) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: failure })
  items.push({ id: 'create', kind: 'submit', form: 'batch', label: t(submit.isPending ? 'form.creating' : 'create.submit'),
    primary: true, disabled: submit.isPending, run: values => create(rest.read(values, fields.read(values))) })
  return <AdminContent {...screen} items={items} />
}
