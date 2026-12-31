import { useLocation } from 'react-router-dom'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { destinationsFromRoot } from '../../facades/knowledge/folder-destinations'
import { useKnowledgeRoot } from '../../facades/knowledge/finder-hooks'
import { useSaveChatAttachmentToDocs } from '../../facades/knowledge/attachment-save'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { Popover } from '../overlays/Popover'
import { FormError } from './FormActions'
import { KnowledgeFolderPicker, type KnowledgeFolderTarget } from './KnowledgeFolderPicker'
import { QueryState } from './QueryState'

const OpenSavedCopy = ({ path, onOpen }: { path: string; onOpen: () => void }) => {
  const { t } = useTranslation('common')
  const navigate = useOpenRoute()
  const { key, pathname } = useLocation()
  const state = pathname.startsWith('/channels/') ? { interfaceChatOriginKey: key } : undefined
  return (
    <button type="button" className="admin-button admin-button-secondary min-h-11" onClick={() => {
      onOpen()
      void navigate(path, { state })
    }}>
      {t('attachment.openSavedCopy')}
    </button>
  )
}

/** One in-viewer action; selecting a folder never downloads and reuploads the file through the browser. */
export const AttachmentSaveToDocs = ({ attachmentId, onOpen }: { attachmentId: string; onOpen: () => void }) => {
  const { t } = useTranslation('common')
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [target, setTarget] = useState<KnowledgeFolderTarget | null>(null)
  const root = useKnowledgeRoot(open)
  // This picker owns the inline failure and remains open for the same-key retry.
  const onError = () => setOpen(true)
  const save = useSaveChatAttachmentToDocs(attachmentId, onError)
  const destinations = destinationsFromRoot(root.data).filter((space) => space.canWrite)
  const targetReady = Boolean(target && destinations.some((space) => space.spaceId === target.spaceId))
  const submit = () => {
    if (!target || !targetReady || save.isPending) return
    save.mutate(target, { onSuccess: () => setOpen(false) })
  }
  if (save.isSuccess) {
    return <>
      <span className="sr-only" role="status">{t('attachment.savedToDocs')}</span>
      <OpenSavedCopy path={save.data.path} onOpen={onOpen} />
    </>
  }
  return <>
    <button aria-expanded={open} aria-haspopup="dialog" className="admin-button admin-button-secondary min-h-11"
      disabled={save.isPending} onClick={() => setOpen((value) => !value)} ref={anchor} type="button">
      {t('attachment.saveToDocs')}
    </button>
    <Popover anchorRef={anchor} className="attachment-docs-picker w-[min(360px,calc(100vw-2rem))] rounded-lg border border-[var(--sep)] bg-[var(--panel)] p-3 shadow-xl"
      label={t('attachment.chooseDocsFolder')} layer="modal" onClose={() => { if (!save.isPending) setOpen(false) }}
      open={open} placement="bottom-end">
      <div className="grid gap-3">
        <p className="text-sm font-semibold text-[var(--tx)]">{t('attachment.chooseDocsFolder')}</p>
        <QueryState className="py-2" emptyLabel={t('attachment.noWritableDocsFolders')}
          errorLabel={t('attachment.docsFoldersFailed')} isEmpty={destinations.length === 0}
          loadingLabel={t('loading')} query={root}>
          {() => <KnowledgeFolderPicker disabled={save.isPending} expanded={expanded} onExpand={setExpanded}
            onSelect={(next) => { save.reset(); setTarget(next) }} roots={destinations} target={target} />}
        </QueryState>
        {targetReady ? <p className="text-sm text-[color:var(--tx2)]">{t('attachment.copyAccess')}</p> : null}
        <FormError>{save.isError ? t('attachment.saveToDocsFailed') : null}</FormError>
        <div className="flex justify-end gap-2">
          <button className="admin-button admin-button-secondary min-h-11" disabled={save.isPending}
            onClick={() => setOpen(false)} type="button">{t('cancel')}</button>
          <button className="admin-button admin-button-primary min-h-11" disabled={!targetReady || save.isPending}
            onClick={submit} type="button">{save.isPending ? t('saving') : t('attachment.saveHere')}</button>
        </div>
      </div>
    </Popover>
  </>
}
