import { useTranslation } from 'react-i18next'

/**
 * An empty canvas says what to do: start with a trigger. The controls to do
 * it are already on screen — the palette on the left names every kind of
 * step — so the words point at them rather than growing a second button.
 */
export const WorkflowCanvasEmptyState = () => {
  const { t } = useTranslation('workflows')
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6">
      <div className="max-w-sm text-center">
        <p className="text-sm font-semibold text-[var(--ink)]">{t('emptyTitle')}</p>
        <p className="mt-1.5 text-xs leading-5 text-[var(--muted)]">{t('emptyHelp')}</p>
      </div>
    </div>
  )
}
