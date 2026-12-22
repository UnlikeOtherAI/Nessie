import {
  AGENT_TODO_MAX_STEPS, AGENT_TODO_STEP_INSTRUCTIONS_MAX, AGENT_TODO_STEP_TITLE_MAX,
  AGENT_TODO_TEMPLATE_DESCRIPTION_MAX, AGENT_TODO_TEMPLATE_NAME_MAX, hasPersonalAgentTodoScope,
  type AgentTodoRecord, type AgentTodoTemplateRecord, type AgentTodoTemplateStepInput,
} from '@nessie/schemas'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCreateAgentTodo, useCreateAgentTodoTemplate, useUpdateAgentTodoTemplate } from '../../../facades/agent-todos/hooks'
import { useAutosave } from '../../../hooks/useAutosave'
import type { AgentRecord } from '../../../lib/api-client'
import type { AdminItem, AdminPublisher, FormValues } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { todoFromTemplate } from '../../../components/features/agents/todos/todo-detail'
import { AdminContent } from './AdminContent'

type Props = AdminPublisher & {
  agent: AgentRecord; admin: boolean; privateHome: boolean; close: () => void
  title: string; items: AdminItem[]
} & ({ mode: 'make'; source: AgentTodoRecord } | { mode: 'edit' | 'copy'; source: AgentTodoTemplateRecord }
  | { mode: 'new'; source?: undefined })

type Row = { id: number; step: AgentTodoTemplateStepInput }
type Draft = { name: string; description: string; rows: Row[] }
const initial = (source: Props['source'], edit: boolean): Draft => !source ? {
  name: '', description: '', rows: [{ id: 0, step: { title: '', instructions: '' } }],
} : ({
  name: 'name' in source ? source.name : source.title,
  description: edit && 'description' in source ? source.description ?? '' : '',
  rows: source.steps.map(({ key, title, instructions }, id) => ({ id, step: { key, title, instructions } })),
})
const valid = (draft: Draft) => !!draft.name.trim() && draft.rows.length > 0
  && draft.rows.every(({ step }) => step.title.trim() && step.instructions.trim())
const changes = (draft: Draft) => ({
  name: draft.name.trim(), description: draft.description.trim() || null, steps: draft.rows.map(row => row.step),
})

export function TodoEditor(props: Props) {
  const { source, mode, agent, admin, privateHome, close, ...screen } = props
  const { t } = useTranslation('agents')
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const editing = mode === 'edit'
  const [draft, setDraft] = useState(() => initial(source, editing))
  const nextId = useRef(draft.rows.length)
  const [asTemplate, setTemplate] = useState(mode === 'make' || editing)
  const personal = hasPersonalAgentTodoScope(agent)
  const allowTeam = source?.visibility !== 'private' && !personal && (!asTemplate || admin)
  const [selected, select] = useState<'private' | 'team'>(
    privateHome && (mode === 'new' || mode === 'copy') ? 'private' : source?.visibility ?? 'team')
  const visibility = allowTeam ? selected : 'private'
  const copyAllowed = admin || source?.visibility === 'private' || (mode === 'new' && personal)
  const [attempted, attempt] = useState(false)
  const [conflict, warn] = useState(false)
  const template = editing ? source : undefined
  const version = useRef(template?.version ?? 0)
  const [generation, reset] = useState(0)
  const create = useCreateAgentTodo()
  const make = useCreateAgentTodoTemplate()
  const update = useUpdateAgentTodoTemplate()
  const creating = create.isPending || make.isPending
  const latest = useRef(0)
  const autosave = useAutosave<{ draft: Draft; sequence: number }>(async patch => {
    if (!template || latest.current !== patch.sequence || !valid(patch.draft)) return false
    const saved = await update.mutateAsync({
      ...changes(patch.draft), agentId: agent.id, templateId: template.id, version: version.current,
    })
    version.current = saved.version
    return true
  })
  useEffect(() => {
    if (!template || update.isPending || template.version <= version.current) return
    // A conflicting server revision also retires the native field ids and any delayed write.
    latest.current++
    version.current = template.version
    setDraft(initial(template, true))
    nextId.current = template.steps.length
    reset(value => value + 1)
    warn(true)
  }, [template, update.isPending])
  const change = (next: Draft, typed: boolean) => {
    setDraft(next)
    warn(false)
    if (!editing) return
    const sequence = ++latest.current
    if (valid(next)) autosave.saveAfterRest({ draft: next, sequence }, typed ? undefined : 0)
  }
  const form = 'todo-' + generation
  const key = (name: string) => form + '-' + name
  const read = (values: FormValues): Draft => ({
    name: values[key('name')] ?? draft.name,
    description: values[key('description')] ?? draft.description,
    rows: draft.rows.map(({ id, step }) => ({ id, step: { ...step,
      title: values[key('title-' + id)] ?? step.title,
      instructions: values[key('instructions-' + id)] ?? step.instructions,
    } })),
  })
  const save = (values: FormValues) => {
    if (creating || editing) return
    const next = read(values)
    setDraft(next)
    attempt(true)
    if (!valid(next)) return
    const { name, description, steps } = changes(next)
    if (asTemplate && (mode === 'make' || copyAllowed)) {
      make.mutate({ agentId: agent.id, name, description, steps, status: 'active', visibility }, { onSuccess: close })
    } else if (!asTemplate && mode === 'new') {
      create.mutate({ agentId: agent.id, title: name, steps, visibility }, { onSuccess: close })
    } else if (!asTemplate && mode === 'copy') {
      create.mutate(todoFromTemplate(agent.id, source, { title: name, steps, visibility }), {
        onSuccess: created => {
          close()
          void open(`/admin/agents/${agent.id}/todos/${created.id}?tab=todos`, { replace: true })
        },
      })
    }
  }
  const items: AdminItem[] = []
  if ((mode === 'copy' || mode === 'new') && copyAllowed) items.push({
    id: 'as-template', kind: 'switchRow', label: t('todos.editor.saveAsTemplate'), checked: asTemplate,
    run: creating ? undefined : () => setTemplate(!asTemplate),
  })
  if (mode === 'new' && !copyAllowed) items.push({ id: 'owner', kind: 'notice', label: t('todos.ownerOnly') })
  if (!editing && privateHome && allowTeam) {
    items.push({ id: 'visibility', kind: 'select', label: t('todos.visibility.label'), selected: visibility,
      choices: (['private', 'team'] as const).map(id => ({
        id, label: t(`todos.visibility.${id}`), run: () => { if (!creating) select(id) },
      })) })
  } else if (!editing) items.push({ id: 'visibility', kind: 'row', label: t('todos.visibility.label'),
    detail: t(`todos.visibility.${visibility}`) })
  const field = (id: string, label: string, value: string, limit: number, area = false, required = true) => {
    items.push({ id: key(id), label, form, kind: area ? 'area' : 'field', value, limit, required, disabled: creating,
      detail: value.length >= limit * 0.8 ? t('todos.editor.counter', { length: value.length, max: limit }) : undefined,
      error: (attempted || editing) && required && !value.trim() ? common('required') : undefined,
      run: editing ? (values: FormValues) => change(read(values), true) : undefined })
  }
  field('name', t(asTemplate ? 'todos.editor.name' : 'todos.editor.todoTitle'), draft.name, AGENT_TODO_TEMPLATE_NAME_MAX)
  if (asTemplate) field('description', t('todos.editor.description'), draft.description,
    AGENT_TODO_TEMPLATE_DESCRIPTION_MAX, true, false)
  items.push({ id: 'count', kind: 'row', label: t('todos.editor.orderedSteps'),
    detail: t('todos.editor.stepCount', { count: draft.rows.length, max: AGENT_TODO_MAX_STEPS }) })
  draft.rows.forEach((row, index) => {
    const number = index + 1
    const move = (delta: number) => {
      const rows = draft.rows.filter(entry => entry !== row)
      if (delta) rows.splice(index + delta, 0, row)
      change({ ...draft, rows }, false)
    }
    const choices = []
    if (index > 0) choices.push({ id: 'up', label: t('todos.editor.moveStepUp', { number }), run: () => move(-1) })
    if (index + 1 < draft.rows.length) choices.push({
      id: 'down', label: t('todos.editor.moveStepDown', { number }), run: () => move(1),
    })
    if (draft.rows.length > 1) choices.push({
      id: 'remove', label: t('todos.editor.remove'), danger: true, run: () => move(0),
    })
    items.push({ id: key('step-' + row.id), kind: 'row', label: t('todos.editor.step', { number }),
      choices: choices.length && !creating ? choices : undefined })
    field('title-' + row.id, t('todos.editor.title'), row.step.title, AGENT_TODO_STEP_TITLE_MAX)
    field('instructions-' + row.id, t('todos.editor.instructions'), row.step.instructions,
      AGENT_TODO_STEP_INSTRUCTIONS_MAX, true)
  })
  items.push({ id: 'add', kind: 'button', label: t('todos.editor.addStep'),
    disabled: draft.rows.length >= AGENT_TODO_MAX_STEPS || creating, run: () => change({
      ...draft, rows: [...draft.rows, { id: nextId.current++, step: { title: '', instructions: '' } }],
    }, false) })
  if (editing) {
    const held = !valid(draft)
    const failed = autosave.state === 'failed'
    items.push({ id: 'status', kind: 'notice', tone: held || conflict || failed ? 'warning' : undefined,
      label: held ? t('todos.editor.held') : conflict ? common('autosave.conflict')
        : common(autosave.state === 'idle' ? 'autosave.automatic' : `autosave.${autosave.state}`) })
    if (failed && !held && !conflict) items.push({
      id: 'retry', kind: 'button', label: common('autosave.retry'), run: autosave.retry,
    })
  } else {
    if (make.isError || create.isError) items.push({
      id: 'error', kind: 'notice', label: t('todos.editor.saveFailed'), tone: 'danger',
    })
    items.push({ id: 'save', form, kind: 'submit', primary: true, disabled: creating, run: save,
      label: t(creating ? 'todos.editor.saving' : asTemplate ? 'todos.editor.saveTemplate' : 'todos.editor.createTodo') })
  }
  const dismiss = () => {
    if (creating) return
    autosave.flush()
    close()
  }
  items.push({ id: 'dismiss', kind: 'button', disabled: creating,
    label: t(editing ? 'todos.editor.close' : 'todos.editor.cancel'), run: dismiss })
  const title = t(editing ? 'todos.editor.editTitle'
    : asTemplate ? 'todos.editor.templateDialogTitle' : 'todos.editor.todoDialogTitle')
  return <AdminContent {...screen} sheet={{ items, title, close: dismiss }} />
}
