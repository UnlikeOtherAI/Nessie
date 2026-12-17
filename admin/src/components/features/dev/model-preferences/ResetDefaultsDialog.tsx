import { useState } from 'react'
import { DEV_MODEL_PRESET_DEFAULTS } from '@nessie/schemas/dev-model-preferences'
import { useTranslation } from 'react-i18next'

import { Dialog } from '../../../shared/Dialog'

export const ResetDefaultsDialog = ({
  open,
  defaultsVersion,
  customRowCount,
  onCancel,
  onConfirm,
}: {
  open: boolean
  defaultsVersion: number
  customRowCount: number
  onCancel: () => void
  onConfirm: (removeCustomRows: boolean) => void
}) => {
  const { t } = useTranslation('dev')
  const [removeCustom, setRemoveCustom] = useState(false)

  const handleClose = () => {
    setRemoveCustom(false)
    onCancel()
  }

  return (
    <Dialog
      footer={
        <div className="flex justify-end gap-2">
          <button
            className="inline-flex h-11 md:h-9 items-center justify-center rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] px-3 text-sm font-semibold text-[color:var(--tx)] hover:border-[color:var(--border-strong)]"
            onClick={handleClose}
            type="button"
          >
            {t('modelPreferences.resetDialog.cancel')}
          </button>
          <button
            className="inline-flex h-11 md:h-9 items-center justify-center rounded-lg bg-[color:var(--danger-strong)] px-3 text-sm font-semibold text-white hover:opacity-90"
            data-testid="dev-model-prefs-confirm-reset"
            onClick={() => {
              const remove = removeCustom
              setRemoveCustom(false)
              onConfirm(remove)
            }}
            type="button"
          >
            {t('modelPreferences.resetDialog.confirm')}
          </button>
        </div>
      }
      onClose={handleClose}
      open={open}
      title={t('modelPreferences.resetDialog.title')}
    >
      <div className="grid gap-3">
        <p className="text-sm text-[color:var(--tx2)]">
          {t('modelPreferences.resetDialog.body', {
            count: DEV_MODEL_PRESET_DEFAULTS.length,
            version: defaultsVersion,
          })}
        </p>
        {customRowCount > 0 ? (
          <label className="flex min-h-7 cursor-pointer items-start gap-2 text-sm text-[color:var(--tx)]">
            <input
              checked={removeCustom}
              className="mt-1 accent-[color:var(--accent)]"
              onChange={(e) => setRemoveCustom(e.target.checked)}
              type="checkbox"
            />
            <span>{t('modelPreferences.resetDialog.removeCustom', { count: customRowCount })}</span>
          </label>
        ) : null}
      </div>
    </Dialog>
  )
}
