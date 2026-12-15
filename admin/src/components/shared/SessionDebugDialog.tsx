import { useRef, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../primitives/icons'
import { Notice } from '../primitives/Notice'
import { Dialog } from './Dialog'

export const SessionDebugIcon = () => <Icon name="debug" size="lg" />

type SessionDebugDialogProps = {
  /** `reserveLabel` is the widest label the button can show, so a state change does not reflow the row. */
  secondaryAction?: { label: string; onClick: () => void; reserveLabel?: string }
  /** Spoken politely when set, for an outcome the sighted user reads off a button. */
  announcement?: string
  actionDisabled?: boolean
  actionLabel: string
  /** Keeps an action with transient feedback (for example “Copied”) from reflowing its row. */
  actionMinWidth?: string
  description: string
  error?: string | null
  onAction: () => void
  onChange?: (value: string) => void
  onClose: () => void
  open: boolean
  pending?: boolean
  pendingLabel?: string
  readOnly?: boolean
  selectOnFocus?: boolean
  textareaLabel: string
  title: string
  value: string
}

export const SessionDebugDialog = ({
  secondaryAction,
  announcement = '',
  actionDisabled = false,
  actionLabel,
  actionMinWidth,
  description,
  error = null,
  onAction,
  onChange,
  onClose,
  open,
  pending = false,
  pendingLabel,
  readOnly = false,
  selectOnFocus = false,
  textareaLabel,
  title,
  value,
}: SessionDebugDialogProps) => {
  const { t } = useTranslation('common')
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (!actionDisabled && !pending) onAction()
  }

  return (
    <Dialog
      description={description}
      dismissDisabled={pending}
      initialFocusRef={textareaRef}
      largeClose
      onClose={onClose}
      open={open}
      size="lg"
      title={title}
    >
      <form
        aria-busy={pending || undefined}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
        onSubmit={handleSubmit}
      >
        <textarea
          aria-label={textareaLabel}
          autoCapitalize="off"
          autoCorrect="off"
          className="admin-input admin-input-mono min-h-32 max-h-60"
          onChange={onChange ? (event) => onChange(event.target.value) : undefined}
          onFocus={selectOnFocus ? (event) => event.currentTarget.select() : undefined}
          readOnly={readOnly}
          ref={textareaRef}
          rows={7}
          spellCheck={false}
          style={{ resize: 'vertical', whiteSpace: 'pre', overflowWrap: 'normal' }}
          value={value}
        />

        {error ? (
          <Notice className="mt-3" radius="xl" role="alert" tone="danger">
            {error}
          </Notice>
        ) : null}

        <span aria-live="polite" className="sr-only">
          {pending ? pendingLabel ?? actionLabel : announcement}
        </span>

        <div className="flex flex-shrink-0 justify-end gap-2 pt-4">
          {secondaryAction ? (
            <button
              className="admin-button admin-button-secondary"
              disabled={pending}
              onClick={secondaryAction.onClick}
              type="button"
            >
              {secondaryAction.reserveLabel ? (
                <span className="inline-grid">
                  <span aria-hidden="true" className="invisible" style={{ gridArea: '1 / 1' }}>
                    {secondaryAction.reserveLabel}
                  </span>
                  <span style={{ gridArea: '1 / 1' }}>{secondaryAction.label}</span>
                </span>
              ) : secondaryAction.label}
            </button>
          ) : null}
          <button
            className="admin-button admin-button-secondary disabled:cursor-not-allowed disabled:opacity-50"
            disabled={pending}
            onClick={onClose}
            type="button"
          >
            {t('cancel')}
          </button>
          <button
            className="admin-button admin-button-primary disabled:cursor-not-allowed disabled:opacity-50"
            disabled={actionDisabled || pending}
            style={actionMinWidth ? { minWidth: actionMinWidth } : undefined}
            type="submit"
          >
            {pending ? pendingLabel ?? actionLabel : actionLabel}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
