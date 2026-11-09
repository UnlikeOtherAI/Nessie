import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSetToolRegistryStatus } from '../../../facades/tool-grants/hooks'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'

type ToolReviewBarProps = {
  onClearSelection: () => void
  reviewableCount: number
  selectedTools: ReadonlyArray<{ id: string; label: string }>
}

/** Selection opens a review dialog; browsing the registry has no batch controls. */
export const ToolReviewBar = ({
  onClearSelection,
  reviewableCount,
  selectedTools,
}: ToolReviewBarProps) => {
  const { t } = useTranslation('workflowTools')
  const { t: commonT } = useTranslation('common')
  const setStatus = useSetToolRegistryStatus()
  const [open, setOpen] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)

  if (selectedTools.length === 0) return null

  const apply = (status: 'active' | 'disabled') => {
    setStatus.mutate(
      { status, toolRegistryEntryIds: selectedTools.map(tool => tool.id) },
      { onSuccess: () => { setOpen(false); onClearSelection() } },
    )
  }

  return <>
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('review.title')}>
      <span className="mr-auto text-sm text-[color:var(--tx3)]">
        {t('review.selectedCount', { selected: selectedTools.length, total: reviewableCount })}
      </span>
      <button className="admin-button" onClick={onClearSelection} type="button">
        {t('review.clear')}
      </button>
      <button className="admin-button admin-button-primary" onClick={() => {
        setStatus.reset()
        setOpen(true)
      }} type="button">
        {t('review.selectedTitle')}
      </button>
    </div>
    <Dialog dismissDisabled={setStatus.isPending} initialFocusRef={cancelRef}
      onClose={() => setOpen(false)} open={open} title={t('review.selectedHeading', { count: selectedTools.length })}
      footer={<FormActions className={[
        '[&>div]:w-full [&>div]:flex-col [&>div]:items-stretch',
        'sm:[&>div]:flex-row sm:[&>div]:items-center',
      ].join(' ')}>
        <button className="admin-button order-3 sm:order-2" disabled={setStatus.isPending}
          onClick={() => setOpen(false)} ref={cancelRef} type="button">{commonT('cancel')}</button>
        <button className="admin-button admin-button-danger order-2 sm:order-1"
          disabled={setStatus.isPending} onClick={() => apply('disabled')} type="button">
          {t('review.disableSelected')}
        </button>
        <button className="admin-button admin-button-primary order-1 sm:order-3" disabled={setStatus.isPending}
          onClick={() => apply('active')} type="button">
          {setStatus.isPending ? t('review.applying') : t('review.approveSelected')}
        </button>
      </FormActions>}>
      <div className="grid gap-3">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {selectedTools.map(tool => <li key={tool.id}>{tool.label}</li>)}
        </ul>
        <p className="text-sm text-[color:var(--tx2)]">{t('review.help')}</p>
        <p className="text-sm text-[color:var(--tx2)]">{t('review.disableHelp')}</p>
        <FormError>{setStatus.isError ? t('review.batchError') : undefined}</FormError>
      </div>
    </Dialog>
  </>
}
