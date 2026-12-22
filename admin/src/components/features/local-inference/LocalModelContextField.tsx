import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentModelOption } from '../../../lib/api-client'
import { useEnterLocalModelContext } from '../../../facades/local-inference/hooks'
import { Notice } from '../../primitives/Notice'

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
  const [failed, setFailed] = useState(false)
  const entered = option.localContextSource === 'entered' ? option.contextWindowTokens : undefined
  const tokens = Number(value)
  const valid = Number.isInteger(tokens) && tokens > 0 && tokens <= MAX_CONTEXT_TOKENS
  const save = () => {
    if (!valid || !option.localInferenceHostId) return
    setFailed(false)
    enter.mutate({ hostId: option.localInferenceHostId, modelName: option.model, contextTokens: tokens }, {
      onError: () => setFailed(true),
      onSuccess: () => {
        setEditing(false)
        onEntered({ ...option, contextWindowTokens: tokens, localContextSource: 'entered' })
      },
    })
  }
  const change = () => { setValue(String(entered)); setEditing(true) }
  return { t, enter, entered, editing, change, value, setValue, valid, save, failed }
}

export const needsLocalContext = (option: AgentModelOption) =>
  option.source === 'local' && option.localContextSource !== 'reported' && !option.localCliEngine

export const LocalModelContextField = ({ option, onEntered }: {
  option: AgentModelOption
  /** The same choice, now with its context, so the waiting save goes through. */
  onEntered: (option: AgentModelOption) => void
}) => {
  const { t, enter, entered, editing, change, value, setValue, valid, save, failed } =
    useLocalModelContext(option, onEntered)
  if (!needsLocalContext(option)) return null
  if (entered !== undefined && !editing) {
    return <p className="text-xs leading-5 text-[color:var(--tx3)]" data-testid="local-model-context-entered">
      {t('localInference.context.entered', { tokens: entered.toLocaleString() })}{' '}
      <button className="underline" onClick={change} type="button">
        {t('localInference.context.change')}
      </button>
    </p>
  }
  return <Notice data-testid="local-model-context" tone="warning">
    <span className="grid gap-2">
      <span>{entered === undefined ? t('localInference.context.missing') : t('localInference.context.edit')}</span>
      <label className="grid gap-1 text-sm">
        <span>{t('localInference.context.label')}</span>
        <input className="admin-input min-h-11!" inputMode="numeric" max={MAX_CONTEXT_TOKENS} min={1}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') save() }}
          placeholder="32768" step={1} type="number" value={value} />
      </label>
      {value && !valid ? <span className="text-xs">{t('localInference.context.invalid')}</span> : null}
      {failed ? <span className="text-xs" role="alert">{t('localInference.context.failed')}</span> : null}
      <span>
        <button className="admin-button admin-button-secondary" disabled={!valid || enter.isPending}
          onClick={save} type="button">
          {t('localInference.context.save')}
        </button>
      </span>
    </span>
  </Notice>
}
