import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { RemoveBoardBody } from '@nessie/schemas'
import { projectBoardName } from '../../../components/features/projects/board-name-presentation'
import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { Dialog } from '../../../components/shared/Dialog'
import { FormError } from '../../../components/shared/FormActions'
import { Select } from '../../../components/shared/FormControls'
import { FormField } from '../../../components/shared/FormField'
import { Section } from '../../../components/shared/PageBody'
import { useRemoveBoard, type BoardRecord } from '../../../facades/boards/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { projectSettingsPath } from '../../../navigation/project-sections'

export const BoardRemovalSection = ({ board, boards, projectId }: {
  board: BoardRecord
  boards: BoardRecord[]
  projectId: string
}) => {
  const { t } = useTranslation('projects')
  const navigate = useOpenRoute()
  const remove = useRemoveBoard(projectId)
  const [step, setStep] = useState<'closed' | 'choice' | 'confirm'>('closed')
  const [action, setAction] = useState<RemoveBoardBody['action']>(board.archivedAt ? 'delete' : 'archive')
  const [target, setTarget] = useState('')
  const [replacement, setReplacement] = useState('')
  const [error, setError] = useState<string>()
  const others = boards.filter((item) => item.id !== board.id && !item.archivedAt)
  const lastBoard = !board.archivedAt && others.length === 0
  const needsReplacement = board.isDefault && action !== 'move'
  const ready = (!needsReplacement || Boolean(replacement)) && (action !== 'move' || Boolean(target))

  const submit = () => {
    const newDefaultBoardId = board.isDefault ? action === 'move' ? target : replacement : undefined
    const input: RemoveBoardBody = action === 'delete'
      ? { action, confirmed: true, newDefaultBoardId }
      : action === 'move'
        ? { action, targetBoardId: target, newDefaultBoardId }
        : { action, newDefaultBoardId }
    setError(undefined)
    remove.mutate({ id: board.id, ...input }, {
      onError: (cause) => setError(formErrorMessage(cause, t('boardSettings.deleteError'))),
      onSuccess: () => {
        setStep('closed')
        void navigate(projectSettingsPath(projectId, 'boards'), { replace: true })
      },
    })
  }
  const choices = (value: string, onChange: (value: string) => void, label: string) => (
    <FormField label={label}>
      <Select onChange={(event) => onChange(event.target.value)} value={value}>
        <option value="">{t('boardRemoval.chooseBoard')}</option>
        {others.map((item) => (
          <option key={item.id} value={item.id}>{projectBoardName(item, t)}</option>
        ))}
      </Select>
    </FormField>
  )

  // Drawn as Settings › General draws deleting the project: below a rule, a
  // bordered button at its own width, and the reason it is off right under it.
  return (
    <div className="border-t border-[color:var(--sep)] pt-6">
      <Section description={t('boardRemoval.description')} title={t('boardSettings.deleteBoard')}>
        <div>
          <button
            className="admin-button admin-button-secondary admin-button-danger"
            disabled={lastBoard || remove.isPending}
            onClick={() => { setError(undefined); setStep('choice') }}
            type="button"
          >{t('boardSettings.deleteBoard')}</button>
          {lastBoard ? <p className="mt-2 text-sm text-[color:var(--tx3)]">{t('boardSettings.minimumBoard')}</p> : null}
        </div>
        <Dialog
          dismissDisabled={remove.isPending}
          onClose={() => setStep('closed')}
          open={step === 'choice'}
          title={t('boardRemoval.title', { name: projectBoardName(board, t) })}
        >
          <div className="grid gap-4">
            <FormField label={t('boardRemoval.ticketChoice')}>
              <Select
                onChange={(event) => setAction(event.target.value as RemoveBoardBody['action'])}
                value={action}
              >
                <option value="delete">{t('boardRemoval.delete')}</option>
                {!board.archivedAt ? <option value="archive">{t('boardRemoval.archive')}</option> : null}
                <option value="move">{t('boardRemoval.move')}</option>
              </Select>
            </FormField>
            <p className="text-sm text-[color:var(--tx2)]">{t(`boardRemoval.${action}Help`)}</p>
            {action === 'move' ? choices(target, setTarget, t('boardRemoval.destination')) : null}
            {needsReplacement ? choices(replacement, setReplacement, t('boardRemoval.replacement')) : null}
            <FormError>{error}</FormError>
            <div className="flex justify-end gap-2">
              <button className="admin-button" disabled={remove.isPending} onClick={() => setStep('closed')} type="button">
                {t('common.cancel')}
              </button>
              <button
                className="admin-button admin-button-primary"
                disabled={!ready || remove.isPending}
                onClick={() => action === 'delete' ? setStep('confirm') : submit()}
                type="button"
              >{t(action === 'delete' ? 'boardRemoval.continue' : `boardRemoval.${action}`)}</button>
            </div>
          </div>
        </Dialog>
        <ConfirmDialog
          body={<>{t('boardRemoval.confirmBody')}<FormError>{error}</FormError></>}
          cancelLabel={t('common.cancel')}
          confirmLabel={t('boardRemoval.delete')}
          destructive
          onCancel={() => setStep('choice')}
          onConfirm={submit}
          open={step === 'confirm'}
          pending={remove.isPending}
          title={t('boardRemoval.confirmTitle', { name: projectBoardName(board, t) })}
        />
      </Section>
    </div>
  )
}
