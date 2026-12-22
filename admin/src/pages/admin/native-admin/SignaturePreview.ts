import { EMAIL_PICTURE_MIMES, SIGNATURE_PICTURE_UPLOAD_MAX_BYTES, type SignatureDesign,
  type SignatureOverview } from '@nessie/schemas'
import { signatureDesignAttachmentIds, signaturePreviewLinks,
  type SignaturePicture } from '@nessie/schemas/email-signature-render'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getBaseUrl } from '../../../lib/api-client'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { isCurrentTeamContent, readTeamContentContext } from '../../../lib/team-content-context'
import { attachmentPath } from '../../../lib/uploads'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { sampleIdentity } from '../../../components/features/email-signatures/signature-preview'
import { signaturePreviewHtml } from '../../../components/features/email-signatures/SignaturePreviewContent'

// The native mail renderer cannot read a blob URL owned by the controller. Use
// the attachment response only for the private draft, never for the saved text.
async function readPicture(id: string, token: string | null, signal: AbortSignal): Promise<SignaturePicture> {
  const headers = new Headers()
  if (token) headers.set('authorization', 'Bearer ' + token)
  const response = await fetch(getBaseUrl() + attachmentPath(id), { headers, signal })
  if (!response.ok || Number(response.headers.get('content-length')) > SIGNATURE_PICTURE_UPLOAD_MAX_BYTES) {
    throw new Error('Invalid signature picture')
  }
  const file = await response.blob()
  if (!EMAIL_PICTURE_MIMES.some(type => type === file.type) || file.size > SIGNATURE_PICTURE_UPLOAD_MAX_BYTES) {
    throw new Error('Invalid signature picture')
  }
  const reader = new FileReader()
  const src = await new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
  const image = new Image()
  image.src = src
  await image.decode()
  return { src, width: image.naturalWidth, height: image.naturalHeight }
}

export function useSignaturePreview(bodyMarkdown: string, design: SignatureDesign | null, overview: SignatureOverview) {
  const { t } = useTranslation('emailSignatures')
  const { token } = useAuthSession()
  const [width, select] = useState<'desktop' | 'phone'>('phone')
  const [pictures, setPictures] = useState<Record<string, SignaturePicture>>({})
  const images = overview.images
  const missing = signatureDesignAttachmentIds(bodyMarkdown, design)
    .filter(id => !images?.some(image => image.attachmentId === id)).join(',')
  useEffect(() => {
    if (!missing) {
      setPictures({})
      return
    }
    const context = readTeamContentContext()
    const controller = new AbortController()
    const stop = () => controller.abort()
    context.signal.addEventListener('abort', stop)
    void Promise.allSettled(missing.split(',').map(async id =>
      [id, await readPicture(id, token, controller.signal)] as const)).then(results => {
      if (isCurrentTeamContent(context) && !controller.signal.aborted) {
        setPictures(Object.fromEntries(results.flatMap(row => row.status === 'fulfilled' ? [row.value] : [])))
      }
    })
    return () => { context.signal.removeEventListener('abort', stop); stop() }
  }, [missing, token])
  const identity = sampleIdentity(bodyMarkdown, overview.fields, { fullName: 'Jana Nováková',
    email: 'jana.novakova@example.com', values: { POSITION: t('library.examplePosition'), PHONE: '+420 212 345 678' } })
  const { html } = signaturePreviewHtml({ bodyMarkdown, design, images, identity }, pictures)
  const rows: AdminItem[] = [{ id: 'width', kind: 'chips', label: t('library.examplePreview'), selected: width,
    choices: (['desktop', 'phone'] as const).map(id => ({ id, label: t(`preview.${id}`), run: () => select(id) })) }]
  if (html) rows.push({ id: 'preview', kind: 'mailBody', value: '', checked: true,
    html: '<div style="max-width:' + (width === 'phone' ? 360 : 600) + 'px">' + signaturePreviewLinks(html) + '</div>' })
  else rows.push({ id: 'empty-preview', kind: 'empty', label: t('preview.empty') })
  return rows
}
