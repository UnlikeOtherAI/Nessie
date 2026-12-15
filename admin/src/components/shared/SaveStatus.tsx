import { useTranslation } from 'react-i18next'
import type { AutosaveState } from '../../hooks/useAutosave'

/**
 * The one line a screen that saves as it changes shows about it
 * (docs/standards/design-system.md → "Settings save as they change"):
 * nothing while there is nothing to say, "Saving…", "Saved" for a moment,
 * or "Couldn't save" with the one way to try again. It keeps its height when
 * quiet, so the controls above it never move. A screen with no other sign that
 * it saves by itself (a whole page of controls and no Save) passes `automatic`,
 * and the quiet line says "Changes save automatically" instead of nothing.
 */
export const SaveStatus = ({ automatic = false, className, error, onRetry, state }: {
  /** Say that changes save by themselves, while there is nothing else to say. */
  automatic?: boolean
  className?: string
  /** What the refused save said, when the surface has a sentence for it. */
  error?: string | null
  onRetry?: () => void
  state: AutosaveState
}) => {
  const { t } = useTranslation('common')
  const base = ['min-h-5 text-xs', className ?? ''].filter(Boolean).join(' ')
  if (state === 'failed') {
    return (
      <span className={`${base} text-[color:var(--danger-text)]`} role="alert">
        {error || t('autosave.failed')}
        {onRetry ? (
          <>
            {' '}
            <button className="underline" onClick={onRetry} type="button">{t('autosave.retry')}</button>
          </>
        ) : null}
      </span>
    )
  }
  return (
    <span aria-live="polite" className={`${base} text-[color:var(--tx3)]`} role="status">
      {state === 'saving' ? t('autosave.saving')
        : state === 'saved' ? t(automatic ? 'autosave.savedAutomatically' : 'autosave.saved')
          : automatic ? t('autosave.automatic') : ''}
    </span>
  )
}
