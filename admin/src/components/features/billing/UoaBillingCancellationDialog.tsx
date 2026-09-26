import {
  useEffect,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import type {
  BillingCancellationConfirmationV1,
  BillingCancellationPreviewV1,
  BillingCancellationSelection,
} from '@unlikeotherai/billing-statement-protocol'
import { OverlayPortal } from '../../overlays/OverlayPortal'
import { useOverlay } from '../../overlays/useOverlay'

const PANEL_BASE_MAX_HEIGHT = 'calc(100dvh - 2rem)'
const PANEL_MAX_HEIGHT = [
  `min(760px, ${PANEL_BASE_MAX_HEIGHT},`,
  `var(--overlay-visible-height, ${PANEL_BASE_MAX_HEIGHT}))`,
].join(' ')

type UoaBillingCancellationDialogProps = {
  confirmation: BillingCancellationConfirmationV1 | null
  error: string | null
  onClose: () => void
  onConfirm: (selection: BillingCancellationSelection | null) => void
  pending: boolean
  preview: BillingCancellationPreviewV1 | null
}

const CloseButton = ({
  disabled,
  onClose,
}: {
  disabled: boolean
  onClose: () => void
}) => {
  const { t } = useTranslation('billing')
  return <button
    aria-label={t('cancellation.close')}
    className={[
      'flex h-7 w-7 items-center justify-center rounded',
      'text-[color:var(--tx3)] hover:bg-[color:var(--overlay)]',
      'hover:text-[color:var(--tx)] disabled:opacity-40',
    ].join(' ')}
    disabled={disabled}
    onClick={onClose}
    type="button"
  >
    <svg
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      viewBox="0 0 24 24"
    >
      <path
        d="M6 18L18 6M6 6l12 12"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  </button>
}

export const UoaBillingCancellationDialog = ({
  confirmation,
  error,
  onClose,
  onConfirm,
  pending,
  preview,
}: UoaBillingCancellationDialogProps) => {
  const { t, i18n } = useTranslation('billing')
  const overlay = useOverlay({
    dismissDisabled: pending,
    id: 'uoa-billing-cancellation',
    kind: 'modal',
    label: t('cancellation.close'),
    onClose,
    open: true,
  })
  const [selection, setSelection] =
    useState<BillingCancellationSelection | null>(null)

  useEffect(() => {
    setSelection(preview?.confirm_action.default_selection ?? null)
  }, [preview])

  const title = confirmation?.title ?? preview?.title ?? t('cancellation.subscription')
  const message = confirmation?.message ?? preview?.message ?? ''

  return (
    <OverlayPortal>
      // Not the shared `Dialog`: a `max-w-2xl` `admin-card` on `--main` with its
      // own `data-testid` panel hook — a different panel family from the shell's
      // `.create-channel-panel`. `useOverlay` still gives it the Back
      // registration, focus trap, drag-safe scrim and layer every other overlay
      // gets (docs/navigation/overview.md §7).
      <div
        {...overlay.scrimProps}
        className={[
          'fixed inset-0 flex items-center justify-center',
          'bg-[var(--scrim-strong)] px-4 backdrop-blur-sm',
        ].join(' ')}
        style={{ ...overlay.layerStyle, paddingBottom: 'var(--overlay-visual-inset, 0px)' }}
      >
        <div
          aria-labelledby="uoa-billing-cancellation-title"
          aria-modal="true"
          className={[
            'admin-card w-full max-w-2xl',
            'overflow-y-auto rounded-xl border border-[color:var(--sep)]',
            'bg-[color:var(--main)] p-6 text-[color:var(--tx)]',
          ].join(' ')}
          data-testid="uoa-cancellation-dialog"
          ref={overlay.panelRef}
          role="dialog"
          style={{ maxHeight: PANEL_MAX_HEIGHT }}
          tabIndex={-1}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2
                className="text-lg font-semibold"
                id="uoa-billing-cancellation-title"
              >
                {title}
              </h2>
              <p className="mt-1 text-sm text-[color:var(--tx2)]">
                {message}
              </p>
            </div>
            <CloseButton disabled={pending} onClose={onClose} />
          </div>

          {preview && !confirmation && (
            <>
              {preview.choices.length > 0 && (
                <fieldset className="mt-5 grid gap-2">
                  <legend className="text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)]">
                    {t('cancellation.chooseWhatToCancel')}
                  </legend>
                  {preview.choices.map((choice) => (
                    <label
                      className={[
                        'mt-1 flex cursor-pointer items-start gap-3 rounded-lg',
                        'border border-[color:var(--sep)] p-3',
                        'has-[:checked]:border-[color:var(--accent)]',
                        'has-[:checked]:bg-[color:var(--accent-soft)]',
                      ].join(' ')}
                      key={choice.id}
                    >
                      <input
                        checked={selection === choice.id}
                        className="mt-1"
                        name="uoa-cancellation-choice"
                        onChange={() => setSelection(choice.id)}
                        type="radio"
                        value={choice.id}
                      />
                      <span>
                        <span className="block text-sm font-semibold">
                          {choice.label}
                        </span>
                        <span className="mt-0.5 block text-xs text-[color:var(--tx2)]">
                          {choice.description}
                        </span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}

              {preview.direct_services.length > 0 && (
                <div className="mt-5">
                  <div className="text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)]">
                    {t('cancellation.directSubscriptions')}
                  </div>
                  {/* Flattened, not nested: this list already sits inside the
                      dialog's own bordered panel, so it draws dividers only. */}
                  <ul className="mt-2 divide-y divide-[color:var(--sep)]">
                    {preview.direct_services.map((service) => (
                      <li className="py-2.5" key={service.service_id}>
                        <div className="text-sm font-semibold">
                          {service.display_name}
                        </div>
                        <div className="mt-1 text-xs text-[color:var(--tx2)]">
                          {t('cancellation.directUsers', { count: service.direct_user_count })}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {preview.indirect_services.length > 0 && (
                <div className="mt-5">
                  <div className="text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)]">
                    {t('cancellation.indirectServices')}
                  </div>
                  <ul className="mt-2 divide-y divide-[color:var(--sep)]">
                    {preview.indirect_services.map((service) => (
                      <li className="py-2.5" key={service.product}>
                        <div className="text-sm font-semibold">
                          {service.display_name}
                        </div>
                        <div className="mt-1 text-xs text-[color:var(--tx2)]">
                          {service.impact}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {error && (
                <div className="mt-4 text-sm text-[color:var(--danger-text)]">
                  {error}
                </div>
              )}

              <div className="mt-6 flex justify-end gap-2">
                <button
                  className="admin-button admin-button-secondary"
                  disabled={pending}
                  onClick={onClose}
                  type="button"
                >
                  {t('cancellation.keepSubscription')}
                </button>
                <button
                  className={[
                    'admin-button admin-button-primary',
                    'disabled:cursor-not-allowed disabled:opacity-50',
                  ].join(' ')}
                  data-testid="uoa-cancellation-confirm"
                  disabled={
                    pending
                    || (preview.confirm_action.selection_required && !selection)
                  }
                  onClick={() => onConfirm(selection)}
                  type="button"
                >
                  {pending ? t('cancellation.confirming') : preview.confirm_action.label}
                </button>
              </div>
            </>
          )}

          {confirmation && (
            <>
              <ul className="mt-5 divide-y divide-[color:var(--sep)]">
                {confirmation.cancelled_services.map((service) => (
                  <li className="py-2.5" key={service.service_id}>
                    <div className="text-sm font-semibold">
                      {service.display_name}
                    </div>
                    {service.effective_at && (
                      <div className="mt-1 text-xs text-[color:var(--tx2)]">
                        {t('cancellation.effective', {
                          date: new Date(service.effective_at).toLocaleDateString(
                            i18n.resolvedLanguage ?? 'en-GB',
                          ),
                        })}
                      </div>
                    )}
                  </li>
                ))}
                {confirmation.indirect_services.map((service) => (
                  <li className="py-2.5" key={service.product}>
                    <div className="text-sm font-semibold">
                      {service.display_name}
                    </div>
                    <div className="mt-1 text-xs text-[color:var(--tx2)]">
                      {service.impact}
                    </div>
                  </li>
                ))}
              </ul>
              <div className="mt-6 flex justify-end">
                <button
                  className="admin-button admin-button-primary"
                  onClick={onClose}
                  type="button"
                >
                  {t('cancellation.close')}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </OverlayPortal>
  )
}
