import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentModelOption } from '../../../lib/api-client'
import { claimError } from '../../../lib/claimed-errors'
import { useEnterLocalModelContext } from '../../../facades/local-inference/hooks'
import { Notice } from '../../primitives/Notice'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'

/** The protocol's local bound; the server refuses more. */
const MAX_CONTEXT_TOKENS = 1_000_000

/**
 * A local model's context window comes from its computer's provider. When the
 * provider reports none, the computer's owner enters it here once, and every
 * agent on that model uses it; the choice is saved again with it. An entered
 * value can be changed; a reported one belongs to the provider and is not shown.
 */
export function useLocalModelContext(option: AgentModelOption, onEntered: (option: AgentModelOption) => void) {
  const { t } = useTranslation('settingsConnections')
  const enter = useEnterLocalModelContext()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const entered = option.localContextSource === 'entered' ? option.contextWindowTokens : undefined
  const tokens = Number(value)
  const valid = Number.isInteger(tokens) && tokens > 0 && tokens <= MAX_CONTEXT_TOKENS
  const save = () => {
    if (enter.isPending || !valid || !option.localInferenceHostId) return
    enter.mutate({ hostId: option.localInferenceHostId, modelName: option.model, contextTokens: tokens }, {
      onError: claimError,
      onSuccess: () => {
        setEditing(false)
        onEntered({ ...option, contextWindowTokens: tokens, localContextSource: 'entered' })
      },
    })
  }
  const change = () => { setValue(String(entered)); setEditing(true) }
  const edit = (next: string) => {
    if (enter.isError) enter.reset()
    setValue(next)
  }
  return { t, enter, entered, editing, change, value, edit, valid, save }
}

export const LocalModelContextField = ({ option, onEntered }: {
  option: AgentModelOption
  /** The same choice, now with its context, so the waiting save goes through. */
  onEntered: (option: AgentModelOption) => void
}) => {
  const { t, enter, entered, editing, change, value, edit, valid, save } =
    useLocalModelContext(option, onEntered)
  if (entered !== undefined && !editing) {
    return <p className="text-xs leading-5 text-[color:var(--tx3)]" data-testid="local-model-context-entered">
      {t('localInference.context.entered', { tokens: entered.toLocaleString() })}{' '}
      <button className="underline" onClick={change} type="button">
        {t('localInference.context.change')}
      </button>
    </p>
  }
  return <Notice data-testid="local-model-context" tone="warning">
    <div className="grid gap-2">
      <span>{entered === undefined ? t('localInference.context.missing') : t('localInference.context.edit')}</span>
      <FormField label={t('localInference.context.label')}
        error={enter.isError ? t('localInference.context.failed') : undefined}
        help={value && !valid ? t('localInference.context.invalid') : undefined}>
        <Input className="min-h-11!" disabled={enter.isPending} inputMode="numeric" max={MAX_CONTEXT_TOKENS} min={1}
          onChange={(event) => edit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            if (!event.repeat) save()
          }}
          placeholder="32768" step={1} type="number" value={value} />
      </FormField>
      <span>
        <button className="admin-button admin-button-secondary"
          disabled={!valid || !option.localInferenceHostId || enter.isPending}
          onClick={save} type="button">
          {t('localInference.context.save')}
        </button>
      </span>
    </div>
  </Notice>
}
