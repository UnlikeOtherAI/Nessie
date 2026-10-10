import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentTodoTemplateRecord, AgentTodoTemplateStepInput } from '@nessie/schemas'
import {
  AGENT_TODO_MAX_STEPS,
  AGENT_TODO_STEP_INSTRUCTIONS_MAX,
  AGENT_TODO_STEP_TITLE_MAX,
  AGENT_TODO_TEMPLATE_DESCRIPTION_MAX,
  AGENT_TODO_TEMPLATE_NAME_MAX,
} from '@nessie/schemas'
import { EMPTY_FORM_ERRORS, toFormErrors } from '../../../../facades/forms/form-errors'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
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
  open: boolean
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

const blankStep = (): AgentTodoTemplateStepInput => ({ instructions: '', title: '' })
const toEditable = (steps?: AgentTodoTemplateStepInput[]): EditableStep[] =>
  (steps?.length ? steps : [blankStep()]).map((step, index) => ({
    id: step.key ?? `step-${index}`,
    step: { ...step },
  }))

export const TodoItemEditor = ({
  initialDescription,
  initialName,
  initialSteps,
  onCancel,
  onSaveTodo,
  onSaveTemplate,
  open,
  saving,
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
  const nextId = useRef(steps.length)

  const updateStep = (index: number, field: 'title' | 'instructions', value: string) => {
    setSteps((current) => current.map((row, rowIndex) => rowIndex === index
      ? { ...row, step: { ...row.step, [field]: value } }
      : row))
  }

  const moveStep = (index: number, delta: -1 | 1) => {
    setSteps((current) => {
      const next = index + delta
      if (next < 0 || next >= current.length) return current
      const reordered = [...current]
      const [step] = reordered.splice(index, 1)
      if (step) reordered.splice(next, 0, step)
      return reordered
    })
  }

  const save = async () => {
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
      onClose={onCancel}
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
        onSubmit={(event) => {
          event.preventDefault()
          void save()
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
          error={formErrors.fieldErrors.name ?? formErrors.fieldErrors.title}
          help={counter(name.length, AGENT_TODO_TEMPLATE_NAME_MAX)}
          label={t(saveAsTemplate ? 'todos.editor.name' : 'todos.editor.todoTitle')}
          required
        >
          <Input
            maxLength={AGENT_TODO_TEMPLATE_NAME_MAX}
            onChange={(event) => setName(event.target.value)}
            disabled={saving}
            required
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
              onChange={(event) => setDescription(event.target.value)}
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
                    onClick={() => setSteps((current) => current.filter((_, rowIndex) => rowIndex !== index))}
                    title={t('todos.editor.remove')}
                    type="button"
                  >
                    <Icon name="trash" size="sm" />
                  </button>
                </div>
              </div>
              <div className="grid gap-3 p-4">
                <FormField help={counter(step.title.length, AGENT_TODO_STEP_TITLE_MAX)} label={t('todos.editor.title')} required>
                  <Input disabled={saving} maxLength={AGENT_TODO_STEP_TITLE_MAX} onChange={(event) => updateStep(index, 'title', event.target.value)} required value={step.title} />
                </FormField>
                <FormField help={counter(step.instructions.length, AGENT_TODO_STEP_INSTRUCTIONS_MAX)} label={t('todos.editor.instructions')} required>
                  <Textarea className="resize-y max-w-full" disabled={saving} maxLength={AGENT_TODO_STEP_INSTRUCTIONS_MAX} onChange={(event) => updateStep(index, 'instructions', event.target.value)} required rows={3} size="compact" value={step.instructions} />
                </FormField>
              </div>
            </div>
          ))}
          <div>
            <button
              className="admin-button admin-button-secondary"
              disabled={saving || steps.length >= AGENT_TODO_MAX_STEPS}
              onClick={() => setSteps((current) => [...current, { id: `new-${nextId.current++}`, step: blankStep() }])}
              type="button"
            >
              {t('todos.editor.addStep')}
            </button>
          </div>
        </div>
        <FormError>{formErrors.formError}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={saving} onClick={onCancel} type="button">{t('todos.editor.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={saving} type="submit">
            {saving ? t('todos.editor.saving') : t(saveAsTemplate ? 'todos.editor.saveTemplate' : 'todos.editor.createTodo')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
