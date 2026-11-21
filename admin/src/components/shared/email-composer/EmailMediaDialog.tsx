import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/react'
import {
  EMAIL_MEDIA_LIMITS, EMAIL_PICTURE_MIMES, EmailLinkPreviewRequestSchema,
  formatEmailDocumentAddress, formatEmailPictureSource,
} from '@nessie/schemas'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { isEmailPictureMime } from '../../../facades/email-media/hooks'
import { useAuthedObjectUrlStateFromPath } from '../../../hooks/useAuthedFile'
import { captureVideoStill } from '../../../lib/capture-video-still'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { useOverlayOwner } from '../../overlays/overlay-owner'
import { TabBar } from '../../primitives/TabBar'
import { Dialog } from '../Dialog'
import { FormActions, FormError } from '../FormActions'
import { Input } from '../FormControls'
import { FormField } from '../FormField'
import { documentCardContent } from '../markdown-editor/markdown-media'
import { imageAltFromFilename } from '../markdown-editor/markdown-editor-upload'
import type { EmailComposerInsertKind, EmailComposerMedia } from './email-composer-media'

type Source = 'computer' | 'link' | 'documents'

export const EmailMediaDialog = ({ editor, kind, media, onClose, range }: {
  editor: Editor
  kind: EmailComposerInsertKind
  media: EmailComposerMedia
  onClose: () => void
  range: { from: number; to: number }
}) => {
  const { t } = useTranslation('common')
  const blocking = useOverlayOwner() === 'modal'
  const [source, setSource] = useState<Source>(kind === 'picture' ? 'computer' : kind === 'video' ? 'link' : 'documents')
  const [selected, setSelected] = useState<KnowledgePageRecord>()
  const [url, setUrl] = useState('')
  const [file, setFile] = useState<File>()
  const [needsPicture, setNeedsPicture] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const video = kind === 'video'
  const document = kind === 'document'
  const labels = {
    picture: t('emailMedia.insertPicture'), video: t('emailMedia.insertVideo'), document: t('emailMedia.insertDocument'),
  }
  const local = source === 'computer'
  const fromLink = source === 'link'
  const fromDocuments = source === 'documents'
  const version = selected?.publishedReadOnly ? selected.publishedVersion : selected?.latestVersion
  const attachmentId = version?.attachmentId
  const previewRequest = EmailLinkPreviewRequestSchema.safeParse({ url: url.trim() })
  const token = useOptionalAuthSession()?.token ?? null
  const videoBytes = useAuthedObjectUrlStateFromPath(
    video && fromDocuments && attachmentId && !needsPicture
      ? formatEmailPictureSource({ attachmentId, variant: 'plain' }) : null, token,
  )
  const missingFile = fromDocuments && !document && selected && !attachmentId
  const waitingOnFile = videoBytes.loading
  const ready = needsPicture ? Boolean(file)
    : local ? Boolean(file) : fromLink ? previewRequest.success
    : document ? Boolean(selected) : Boolean(attachmentId) || Boolean(video && missingFile)

  const closeWith = (content: Parameters<Editor['commands']['insertContent']>[0]) => {
    if (editor.isDestroyed || !editor.isEditable) return
    const end = editor.state.doc.content.size
    editor.commands.insertContentAt({ from: Math.min(range.from, end), to: Math.min(range.to, end) }, content)
    onClose()
    requestAnimationFrame(() => { if (!editor.isDestroyed) editor.commands.focus() })
  }
  const add = async () => {
    if (!ready || submitting.current) return
    setError('')
    submitting.current = true
    setBusy(true)
    const controller = new AbortController()
    active.current = controller
    const documentHref = selected ? formatEmailDocumentAddress({ pageId: selected.id, spaceId: selected.spaceId }) : ''
    const addPicture = (id: string, alt: string, href?: string) => {
      if (controller.signal.aborted) return
      closeWith({
        type: 'image',
        attrs: { alt: alt.slice(0, EMAIL_MEDIA_LIMITS.descriptionCharacters), href,
          src: formatEmailPictureSource({ attachmentId: id, variant: video ? 'play' : 'plain' }) },
      })
    }
    try {
      if (document && selected) {
        closeWith(documentCardContent(selected.title, documentHref))
      } else if (file && (needsPicture || local)) {
        const { id } = await media.uploadPicture(file)
        addPicture(id, video ? selected?.title ?? imageAltFromFilename(file.name) : imageAltFromFilename(file.name),
          video ? fromLink ? url.trim() : documentHref : undefined)
      } else if (fromLink && previewRequest.success) {
        const result = await media.previewLink(previewRequest.data)
        addPicture(result.attachmentId, result.title ?? t('emailMedia.video'), previewRequest.data.url)
      } else if (video && selected) {
        if (!videoBytes.url) throw new Error('Video bytes are unavailable')
        const still = await captureVideoStill(videoBytes.url, `${selected.title}.jpg`, controller.signal)
        const { id } = await media.uploadPicture(still)
        addPicture(id, selected.title, documentHref)
      } else if (selected && attachmentId) {
        addPicture(attachmentId, selected.title)
      }
    } catch {
      if (controller.signal.aborted) return
      if (video && !needsPicture) setNeedsPicture(true)
      else setError(t('emailMedia.uploadFailed', { name: file?.name }))
    } finally {
      submitting.current = false
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const filePicker = (
    <FormField label={needsPicture ? t('emailMedia.chooseVideoPicture') : t('emailMedia.choosePicture')}>
      <Input accept={EMAIL_PICTURE_MIMES.join(',')} disabled={busy} key={source}
        onChange={(event) => {
          const chosen = event.target.files?.[0]
          setError('')
          if (chosen && (!isEmailPictureMime(chosen.type) || chosen.size > EMAIL_MEDIA_LIMITS.pictureSourceBytes)) {
            setFile(undefined)
            setError(t('emailMedia.pictureFormat'))
          } else setFile(chosen)
        }} type="file" />
    </FormField>
  )

  return (
    <Dialog blocking={blocking} description={video ? t('emailMedia.videoHelp') : undefined} dismissDisabled={busy}
      footer={<FormActions>
        <button className="admin-button admin-button-secondary" disabled={busy} onClick={onClose} type="button">
          {t('cancel')}
        </button>
        <button className="admin-button admin-button-primary" disabled={busy || !ready || Boolean(waitingOnFile)}
          onClick={() => void add()} type="button">
          {busy ? t('emailMedia.adding') : t('emailMedia.add')}
        </button>
      </FormActions>} onClose={onClose} open title={labels[kind]}>
      <div className="grid gap-3 py-3">
        {!document ? (
          <TabBar<Source> ariaLabel={t('emailMedia.source')} fullWidth onChange={(next) => {
            setSource(next); setSelected(undefined); setNeedsPicture(false); setFile(undefined); setError('')
          }} items={[
            kind === 'picture' ? { value: 'computer', label: t('emailMedia.fromComputer'), disabled: busy }
              : { value: 'link', label: t('emailMedia.fromLink'), disabled: busy },
            { value: 'documents', label: t('emailMedia.fromDocuments'), disabled: busy },
          ]} role="radiogroup" touchTarget value={source} />
        ) : null}
        {local ? filePicker : null}
        {fromLink ? (
          <FormField label={t('emailMedia.videoLink')}
            error={url && !previewRequest.success ? t('emailMedia.invalidVideoLink') : undefined}>
            <Input disabled={busy || needsPicture} inputMode="url" maxLength={EMAIL_MEDIA_LIMITS.linkCharacters}
              onChange={(event) => setUrl(event.target.value)} type="url" value={url} />
          </FormField>
        ) : null}
        {fromDocuments ? <media.DocumentPicker disabled={busy || needsPicture} kind={kind}
          onSelect={(selection) => { setSelected(selection); setError('') }} selectedId={selected?.id} /> : null}
        {waitingOnFile ? <p role="status" className="text-sm text-[color:var(--tx3)]">{t('emailMedia.loadingFile')}</p> : null}
        {missingFile && !video ? <FormError>{t('emailMedia.fileUnavailable', { name: selected?.title })}</FormError> : null}
        {needsPicture ? <>
          <p role="status" className="text-sm text-[color:var(--tx2)]">{t('emailMedia.noVideoPicture')}</p>
          {filePicker}
          <button className="admin-button admin-button-secondary w-fit" disabled={busy}
            onClick={() => { setNeedsPicture(false); setFile(undefined); setError('') }} type="button">
            {t('emailMedia.changeVideo')}
          </button>
        </> : null}
        <FormError>{error}</FormError>
      </div>
    </Dialog>
  )
}
