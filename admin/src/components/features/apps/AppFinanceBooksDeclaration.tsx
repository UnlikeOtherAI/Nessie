import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceBooksConfigure, FinanceBooksPreparation } from '@nessie/schemas'
import { ConfirmDialog } from '../../shared/ConfirmDialog'

/** Only a concrete unchecked human control creates a declaration. Fixture presses are synthetic evidence. */
export const AppFinanceBooksDeclaration = ({ preparation, teamName, connectionLabel, busy, onConfirm, onCancel }: {
  preparation: FinanceBooksPreparation; teamName: string; connectionLabel: string; busy: boolean
  onConfirm: (input: FinanceBooksConfigure) => void; onCancel: () => void
}) => {
  const { t } = useTranslation('apps')
  const [checked, setChecked] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [key] = useState(() => crypto.randomUUID())
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    const update = () => setExpired(Date.now() >= Date.parse(preparation.expiresAt))
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [preparation.expiresAt])
  const setup = preparation.setup
  const declaration = t('books.declaration', { team: teamName, teamId: setup.teamId,
    connection: connectionLabel, connectionId: setup.connection.id, books: setup.books.name, booksId: setup.books.id })
  if (expired) return <div className="grid gap-3"><p role="status">{t('books.errors.preparationExpired')}</p>
    <button className="admin-button admin-button-secondary" onClick={onCancel} type="button">{t('books.checkAgain')}</button></div>
  return <div className="grid gap-4" data-nessie-private>
    <label className="flex min-h-11 items-start gap-3 py-2">
      <input checked={checked} className="mt-1" disabled={busy} onChange={event => setChecked(event.target.checked)}
        type="checkbox" />
      <span className="break-words">{declaration}</span>
    </label>
    <div className="flex flex-wrap gap-2">
      <button className="admin-button admin-button-primary" disabled={!checked || busy} onClick={() => setConfirm(true)}
        type="button">{t('books.save')}</button>
      <button className="admin-button admin-button-secondary" disabled={busy} onClick={onCancel}
        type="button">{t('books.cancel')}</button>
    </div>
    <ConfirmDialog body={<div data-nessie-private>{declaration}</div>} cancelLabel={t('books.cancel')} confirmLabel={t('books.save')} onCancel={() => setConfirm(false)}
      onConfirm={() => { if (checked && !expired) onConfirm({ contractVersion: 1, key,
        preparationId: preparation.preparationId, expectedGenerationId: setup.binding?.generationId ?? null,
        exclusiveSalesOwnership: true }) }} open={confirm} pending={busy} title={t('books.confirmTitle')} />
  </div>
}
