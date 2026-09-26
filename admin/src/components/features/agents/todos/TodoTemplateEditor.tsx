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
import { FormActions, FormError } from '../../../shared/FormActions'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'

type TodoTemplateEditorProps = {
  onCancel: () => void
  onSave: (input: {
    description: string | null
    name: string
    steps: AgentTodoTemplateStepInput[]
  }) => Promise<void>
  saving: boolean
  template?: AgentTodoTemplateRecord
}

// `key` is the template's durable step identity. A new step does not receive
// one until it is saved, so the editor needs its own stable row identity while
// a person is still writing its title.
type EditableStep = {
  editorId: string
  step: AgentTodoTemplateStepInput
}

const blankStep = (): AgentTodoTemplateStepInput => ({ instructions: '', title: '' })

const templateSteps = (template?: AgentTodoTemplateRecord): AgentTodoTemplateStepInput[] =>
  template?.steps.map((step) => ({ ...step })) ?? [blankStep()]

const counter = (length: number, max: number, t: (key: string, options?: Record<string, unknown>) => string) => (
  <span className="block text-right">{t('todos.editor.counter', { length, max })}</span>
)

export const TodoTemplateEditor = ({
  onCancel,
  onSave,
  saving,
  template,
}: TodoTemplateEditorProps) => {
  const { t } = useTranslation('agents')
  const [name, setName] = useState(template?.name ?? '')
  const [description, setDescription] = useState(template?.description ?? '')
  const [steps, setSteps] = useState<EditableStep[]>(() =>
    templateSteps(template).map((step, index) => ({
      editorId: step.key ?? `new-${index}`,
      step,
    })),
  )
  const nextEditorStepId = useRef(steps.length)
  const [formErrors, setFormErrors] = useState(EMPTY_FORM_ERRORS)

  const setStep = (
    index: number,
    field: 'instructions' | 'title',
    value: string,
  ) => {
    setSteps((current) => current.map((entry, stepIndex) =>
      stepIndex === index ? { ...entry, step: { ...entry.step, [field]: value } } : entry,
    ))
  }

  const moveStep = (index: number, direction: -1 | 1) => {
    setSteps((current) => {
      const destination = index + direction
      if (destination < 0 || destination >= current.length) return current
      const reordered = [...current]
      const [step] = reordered.splice(index, 1)
      if (!step) return current
      reordered.splice(destination, 0, step)
      return reordered
    })
  }

  const removeStep = (index: number) => {
    setSteps((current) => current.length === 1 ? current : current.filter((_, i) => i !== index))
  }

  const save = () => {
    setFormErrors(EMPTY_FORM_ERRORS)
    void onSave({
      description: description.trim() || null,
      name: name.trim(),
      steps: steps.map(({ step }) => step),
    }).catch((error) => setFormErrors(toFormErrors(error)))
  }

  return (
    <form
      className="grid gap-4 rounded-xl border border-[color:var(--accent)] bg-[color:var(--panel)] p-4"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-[color:var(--tx)]">
          {template ? t('todos.editor.editTitle') : t('todos.editor.newTitle')}
        </h3>
        <span className="text-xs text-[color:var(--tx3)]">
          {t('todos.editor.stepCount', { count: steps.length, max: AGENT_TODO_MAX_STEPS })}
        </span>
      </div>

      <FormField
        error={formErrors.fieldErrors.name}
        help={counter(name.length, AGENT_TODO_TEMPLATE_NAME_MAX, t)}
        label={t('todos.editor.name')}
        required
      >
        <Input
          maxLength={AGENT_TODO_TEMPLATE_NAME_MAX}
          onChange={(event) => setName(event.target.value)}
          required
          value={name}
        />
      </FormField>

      <FormField
        error={formErrors.fieldErrors.description}
        help={counter(description.length, AGENT_TODO_TEMPLATE_DESCRIPTION_MAX, t)}
        label={t('todos.editor.description')}
      >
        <Textarea
          className="resize-y"
          maxLength={AGENT_TODO_TEMPLATE_DESCRIPTION_MAX}
          onChange={(event) => setDescription(event.target.value)}
          rows={3}
          size="compact"
          value={description}
        />
      </FormField>

      <div className="grid gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)]">
            {t('todos.editor.orderedSteps')}
          </div>
          <button
            className="admin-button admin-button-secondary"
            disabled={steps.length >= AGENT_TODO_MAX_STEPS}
            onClick={() => {
              setSteps((current) => [
                ...current,
                { editorId: `new-${nextEditorStepId.current++}`, step: blankStep() },
              ])
            }}
            type="button"
          >
            {t('todos.editor.addStep')}
          </button>
        </div>

        {steps.map(({ editorId, step }, index) => (
          <fieldset
            className="grid gap-3 rounded-xl border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] p-3"
            key={editorId}
          >
            <legend className="px-1 text-xs font-semibold text-[color:var(--tx2)]">
              {t('todos.editor.step', { number: index + 1 })}
            </legend>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                aria-label={t('todos.editor.moveStepUp', { number: index + 1 })}
                className="admin-button admin-button-secondary"
                disabled={index === 0}
                onClick={() => moveStep(index, -1)}
                type="button"
              >
                {t('todos.editor.moveUp')}
              </button>
              <button
                aria-label={t('todos.editor.moveStepDown', { number: index + 1 })}
                className="admin-button admin-button-secondary"
                disabled={index === steps.length - 1}
                onClick={() => moveStep(index, 1)}
                type="button"
              >
                {t('todos.editor.moveDown')}
              </button>
              <button
                className="admin-button admin-button-danger"
                disabled={steps.length === 1}
                onClick={() => removeStep(index)}
                type="button"
              >
                {t('todos.editor.remove')}
              </button>
            </div>
            <FormField help={counter(step.title.length, AGENT_TODO_STEP_TITLE_MAX, t)} label={t('todos.editor.title')} required>
              <Input
                maxLength={AGENT_TODO_STEP_TITLE_MAX}
                onChange={(event) => setStep(index, 'title', event.target.value)}
                required
                value={step.title}
              />
            </FormField>
            <FormField
              help={counter(step.instructions.length, AGENT_TODO_STEP_INSTRUCTIONS_MAX, t)}
              label={t('todos.editor.instructions')}
              required
            >
              <Textarea
                className="resize-y"
                maxLength={AGENT_TODO_STEP_INSTRUCTIONS_MAX}
                onChange={(event) => setStep(index, 'instructions', event.target.value)}
                required
                rows={4}
                size="compact"
                value={step.instructions}
              />
            </FormField>
          </fieldset>
        ))}
      </div>

      <FormError>{formErrors.formError}</FormError>

      <FormActions>
        <button className="admin-button admin-button-secondary" onClick={onCancel} type="button">
          {t('todos.editor.cancel')}
        </button>
        <button className="admin-button admin-button-primary" disabled={saving} type="submit">
          {saving ? t('todos.editor.saving') : template ? t('todos.editor.save') : t('todos.editor.create')}
        </button>
      </FormActions>
    </form>
  )
}
