import './todo-step-editor.css'
import { ApiClientError } from '@nessie/client-core'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentTodoTemplateRecord, AgentTodoTemplateStepInput } from '@nessie/schemas'
import {
  AGENT_TODO_MAX_STEPS,
  AGENT_TODO_STEP_INSTRUCTIONS_MAX,
  AGENT_TODO_STEP_TITLE_MAX,
  AGENT_TODO_TEMPLATE_DESCRIPTION_MAX,
  AGENT_TODO_TEMPLATE_NAME_MAX,
} from '@nessie/schemas'
import { EMPTY_FORM_ERRORS, formErrorMessage, toFormErrors } from '../../../../facades/forms/form-errors'
import { useAutosave } from '../../../../hooks/useAutosave'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { SaveStatus } from '../../../shared/SaveStatus'
import { FormField } from '../../../shared/FormField'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { Icon } from '../../../primitives/icons'
import { Switch } from '../../../primitives/Switch'

type TodoItemEditorProps = {
  initialDescription?: string | null
  initialName?: string
  initialSteps?: AgentTodoTemplateStepInput[]
  onCancel: () => void
  onSaveTodo: (input: { title: string; steps: AgentTodoTemplateStepInput[];
    templateId?: string; visibility: 'private' | 'team' }) => Promise<void>
  onSaveTemplate: (input: {
    name: string
    description: string | null
    steps: AgentTodoTemplateStepInput[]
    visibility: 'private' | 'team'
  }) => Promise<void>
  /**
   * An existing template's fields, saved as they change against the revision
   * read; resolves to the template's new revision. Only with `template`.
   */
  onUpdateTemplate?: (change: TemplateFields, version: number) => Promise<number>
  open: boolean
  /** A create is on its way. */
  saving: boolean
  allowTemplateCreation?: boolean
  allowPrivate?: boolean
  allowTeamTodo?: boolean
  allowTeamTemplate?: boolean
  initialVisibility?: 'private' | 'team'
  template?: AgentTodoTemplateRecord
  templateMode?: boolean
  templateModeLocked?: boolean
}

type EditableStep = { id: string; step: AgentTodoTemplateStepInput }
type TemplateFields = { description: string | null; name: string; steps: AgentTodoTemplateStepInput[] }

const blankStep = (): AgentTodoTemplateStepInput => ({ instructions: '', title: '' })
const toEditable = (steps?: AgentTodoTemplateStepInput[]): EditableStep[] =>
  (steps?.length ? steps : [blankStep()]).map((step, index) => ({
    // Colons cannot occur in a stored step key. A saved "new-1" must not
    // share a React row with the first step added in this editor.
    id: step.key ?? `initial:${index}`,
    step: { ...step },
  }))

/**
 * A new to-do or template, created with its one button — or an existing
 * template, which saves as it changes (docs/standards/design-system.md →
 * "Settings save as they change"): its name, description and step wording
 * when typing rests or the field is left, an added, moved or removed step at
 * once, always as the whole template against the revision it was read at. A
 * template with a nameless or empty step is held, saying why, until it holds;
 * a newer revision saved elsewhere is taken into the fields and said on the
 * one line. Close is the only other button.
 */
export const TodoItemEditor = ({
  initialDescription,
  initialName,
  initialSteps,
  onCancel,
  onSaveTodo,
  onSaveTemplate,
  onUpdateTemplate,
  open,
  saving: creating,
  allowTemplateCreation = true,
  allowPrivate = false,
  allowTeamTodo = true,
  allowTeamTemplate = true,
  initialVisibility = 'team',
  template,
  templateMode = false,
  templateModeLocked = false,
}: TodoItemEditorProps) => {
  const { t } = useTranslation('agents')
  const { t: common } = useTranslation('common')
  // A limit is worth a line only once it is close.
  const counter = (length: number, max: number) =>
    length >= max * 0.8 ? t('todos.editor.counter', { length, max }) : undefined
  const [name, setName] = useState(initialName ?? template?.name ?? '')
  const [description, setDescription] = useState(initialDescription ?? template?.description ?? '')
  const [saveAsTemplate, setSaveAsTemplate] = useState(templateMode || Boolean(template))
  const [visibility, setVisibility] = useState<'private' | 'team'>(initialVisibility)
  const [steps, setSteps] = useState<EditableStep[]>(() => toEditable(
    initialSteps ?? template?.steps.map(({ key, title, instructions }) => ({ key, title, instructions })),
  ))
  const [formErrors, setFormErrors] = useState(EMPTY_FORM_ERRORS)
  const [attempted, setAttempted] = useState(false)
  const nextId = useRef(steps.length)
  const editing = Boolean(template && onUpdateTemplate)
  const saving = editing ? false : creating

  // The revision the next save is made against: the template as read, then each save that landed.
  const version = useRef(template?.version ?? 0)
  // Each edit replaces the entire draft. This also retires a draft queued
  // behind an in-flight write, which cancelling the typing timer cannot do.
  const latestEdit = useRef(0)
  const [failure, setFailure] = useState<string | null>(null)
  const autosave = useAutosave<{ edit: number; fields: TemplateFields }>(async ({ edit, fields }) => {
    if (!onUpdateTemplate || edit !== latestEdit.current) return false
    const savedVersion = await onUpdateTemplate(fields, version.current)
    version.current = Math.max(version.current, savedVersion)
  }, (_change, error) => {
    // A newer revision is on its way back (the template is read again); it says so when it lands.
    setFailure(error instanceof ApiClientError && error.status === 409 ? null
      : formErrorMessage(error, t('todos.editor.saveFailed')))
  })
  const { clearPending } = autosave
  const [conflict, setConflict] = useState(false)
  // Somebody else's revision: it is what the fields show, and what the next save builds on.
  useEffect(() => {
    if (!editing || !template || template.version <= version.current) return
    clearPending()
    latestEdit.current++
    version.current = template.version
    setName(template.name)
    setDescription(template.description ?? '')
    setSteps(toEditable(template.steps.map(({ key, title, instructions }) => ({ key, title, instructions }))))
    setConflict(true)
  }, [clearPending, editing, template])

  const holds = (fields: TemplateFields) => Boolean(fields.name.trim())
    && fields.steps.every((step) => step.title.trim() && step.instructions.trim())
  type FieldChange = Partial<{ description: string; name: string; rows: EditableStep[] }>
  const fieldsOf = (next: FieldChange = {}): TemplateFields => ({
    description: (next.description ?? description).trim() || null,
    name: (next.name ?? name).trim(),
    steps: (next.rows ?? steps).map(({ step }) => step),
  })
  /** On an existing template, the whole template as it now reads — sent now, or when typing rests. */
  const write = (next: FieldChange, typed: boolean) => {
    if (!editing) return
    clearPending()
    const edit = ++latestEdit.current
    setConflict(false)
    setFailure(null)
    const fields = fieldsOf(next)
    if (!holds(fields)) return
    if (typed) autosave.saveAfterRest({ edit, fields })
    else autosave.save({ edit, fields })
  }

  const updateStep = (index: number, field: 'title' | 'instructions', value: string) => {
    const rows = steps.map((row, rowIndex) => rowIndex === index
      ? { ...row, step: { ...row.step, [field]: value } }
      : row)
    setSteps(rows)
    write({ rows }, true)
  }

  const moveStep = (index: number, delta: -1 | 1) => {
    const next = index + delta
    if (next < 0 || next >= steps.length) return
    const rows = [...steps]
    const [step] = rows.splice(index, 1)
    if (step) rows.splice(next, 0, step)
    setSteps(rows)
    write({ rows }, false)
  }

  const setRows = (rows: EditableStep[]) => {
    setSteps(rows)
    write({ rows }, false)
  }

  const save = async () => {
    setAttempted(true)
    if (!holds(fieldsOf())) return
    setFormErrors(EMPTY_FORM_ERRORS)
    const stepsInput = steps.map(({ step }) => step)
    try {
      if (saveAsTemplate) {
        await onSaveTemplate({ name: name.trim(), description: description.trim() || null,
          steps: stepsInput, visibility })
      } else {
        await onSaveTodo({ title: name.trim(), steps: stepsInput, visibility })
      }
      onCancel()
    } catch (error) {
      setFormErrors(toFormErrors(error))
    }
  }

  return (
    <Dialog
      dismissDisabled={saving}
      onClose={() => {
        autosave.flush()
        onCancel()
      }}
      open={open}
      size="lg"
      title={t(template
        ? 'todos.editor.editTitle'
        : saveAsTemplate
          ? 'todos.editor.templateDialogTitle'
          : 'todos.editor.todoDialogTitle')}
    >
      <form
        className="grid gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (!editing) void save()
        }}
      >
        <div className="flex flex-wrap items-center justify-end gap-3">
          <div className="flex items-center gap-3">
            <span className="text-sm text-[color:var(--tx2)]">{t('todos.editor.saveAsTemplate')}</span>
            <Switch
              checked={saveAsTemplate}
              disabled={saving || templateModeLocked || Boolean(template) || !allowTemplateCreation}
              label={t('todos.editor.saveAsTemplate')}
              onChange={(next) => {
                setSaveAsTemplate(next)
                if (next && !allowTeamTemplate && allowPrivate) setVisibility('private')
              }}
            />
          </div>
        </div>
        {!allowTemplateCreation && !saveAsTemplate ? (
          <p className="text-xs text-[color:var(--tx3)]">{t('todos.ownerOnly')}</p>
        ) : null}
        {!template && allowPrivate && (saveAsTemplate ? allowTeamTemplate : allowTeamTodo) ? (
          <FormField label={t('todos.visibility.label')}>
            <Select disabled={saving} onChange={(event) => setVisibility(
              event.target.value === 'private' ? 'private' : 'team')}
            value={visibility}>
              <option value="private">{t('todos.visibility.private')}</option>
              <option value="team">{t('todos.visibility.team')}</option>
            </Select>
          </FormField>
        ) : null}
        <FormField
          error={formErrors.fieldErrors.name ?? formErrors.fieldErrors.title
            ?? (attempted && !name.trim() ? common('required') : undefined)}
          help={counter(name.length, AGENT_TODO_TEMPLATE_NAME_MAX)}
          label={t(saveAsTemplate ? 'todos.editor.name' : 'todos.editor.todoTitle')}
          required
        >
          <Input
            maxLength={AGENT_TODO_TEMPLATE_NAME_MAX}
            onBlur={editing ? autosave.flush : undefined}
            onChange={(event) => {
              setName(event.target.value)
              write({ name: event.target.value }, true)
            }}
            disabled={saving}
            value={name}
          />
        </FormField>
        {saveAsTemplate ? (
          <FormField
            error={formErrors.fieldErrors.description}
            help={counter(description.length, AGENT_TODO_TEMPLATE_DESCRIPTION_MAX)}
            label={t('todos.editor.description')}
          >
            <Textarea
              className="resize-y"
              maxLength={AGENT_TODO_TEMPLATE_DESCRIPTION_MAX}
              onBlur={editing ? autosave.flush : undefined}
              onChange={(event) => {
                setDescription(event.target.value)
                write({ description: event.target.value }, true)
              }}
              disabled={saving}
              rows={2}
              size="compact"
              value={description}
            />
          </FormField>
        ) : null}
        <div className="grid gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="admin-section-heading">{t('todos.editor.orderedSteps')}</h3>
            <span className="text-xs text-[color:var(--tx3)]">
              {t('todos.editor.stepCount', { count: steps.length, max: AGENT_TODO_MAX_STEPS })}
            </span>
          </div>
          {steps.map(({ id, step }, index) => (
            <div
              aria-label={t('todos.editor.step', { number: index + 1 })}
              className="record-list-frame todo-step-editor"
              key={id}
              role="group"
            >
              <div className="todo-step-editor-head">
                <span className="todo-step-editor-title">
                  {t('todos.editor.step', { number: index + 1 })}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    aria-label={t('todos.editor.moveStepUp', { number: index + 1 })}
                    className="todo-step-editor-action"
                    disabled={saving || index === 0}
                    onClick={() => moveStep(index, -1)}
                    title={t('todos.editor.moveUp')}
                    type="button"
                  >
                    <Icon name="arrowUp" size="sm" />
                  </button>
                  <button
                    aria-label={t('todos.editor.moveStepDown', { number: index + 1 })}
                    className="todo-step-editor-action"
                    disabled={saving || index === steps.length - 1}
                    onClick={() => moveStep(index, 1)}
                    title={t('todos.editor.moveDown')}
                    type="button"
                  >
                    <Icon name="arrowDown" size="sm" />
                  </button>
                  <button
                    aria-label={`${t('todos.editor.remove')} — ${t('todos.editor.step', { number: index + 1 })}`}
                    className="todo-step-editor-action todo-step-editor-remove"
                    disabled={saving || steps.length === 1}
                    onClick={() => setRows(steps.filter((_, rowIndex) => rowIndex !== index))}
                    title={t('todos.editor.remove')}
                    type="button"
                  >
                    <Icon name="trash" size="sm" />
                  </button>
                </div>
              </div>
              <div className="grid gap-3 p-4">
                <FormField error={attempted && !step.title.trim() ? common('required') : undefined}
                  help={counter(step.title.length, AGENT_TODO_STEP_TITLE_MAX)} label={t('todos.editor.title')} required>
                  <Input disabled={saving} maxLength={AGENT_TODO_STEP_TITLE_MAX}
                    onBlur={editing ? autosave.flush : undefined}
                    onChange={(event) => updateStep(index, 'title', event.target.value)} value={step.title} />
                </FormField>
                <FormField error={attempted && !step.instructions.trim() ? common('required') : undefined}
                  help={counter(step.instructions.length, AGENT_TODO_STEP_INSTRUCTIONS_MAX)} label={t('todos.editor.instructions')} required>
                  <Textarea className="resize-y max-w-full" disabled={saving} maxLength={AGENT_TODO_STEP_INSTRUCTIONS_MAX}
                    onBlur={editing ? autosave.flush : undefined}
                    onChange={(event) => updateStep(index, 'instructions', event.target.value)}
                    rows={3} size="compact" value={step.instructions} />
                </FormField>
              </div>
            </div>
          ))}
          <div>
            <button
              className="admin-button admin-button-secondary"
              disabled={saving || steps.length >= AGENT_TODO_MAX_STEPS}
              onClick={() => setRows([...steps, { id: `new:${nextId.current++}`, step: blankStep() }])}
              type="button"
            >
              {t('todos.editor.addStep')}
            </button>
          </div>
        </div>
        <FormError>{formErrors.formError}</FormError>
        {editing && !holds(fieldsOf()) ? (
          <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('todos.editor.held')}</p>
        ) : null}
        {editing ? (
          <FormActions>
            <SaveStatus
              error={conflict ? common('autosave.conflict') : failure}
              onRetry={conflict ? undefined : () => write({}, false)}
              state={conflict ? 'failed' : !holds(fieldsOf()) ? 'idle' : autosave.state}
            />
            <button className="admin-button admin-button-secondary" onClick={() => {
              autosave.flush()
              onCancel()
            }} type="button">{t('todos.editor.close')}</button>
          </FormActions>
        ) : (
          <FormActions>
            <button className="admin-button admin-button-secondary" disabled={saving} onClick={onCancel} type="button">{t('todos.editor.cancel')}</button>
            <button className="admin-button admin-button-primary" disabled={saving} type="submit">
              {saving ? t('todos.editor.saving') : t(saveAsTemplate ? 'todos.editor.saveTemplate' : 'todos.editor.createTodo')}
            </button>
          </FormActions>
        )}
      </form>
    </Dialog>
  )
}
