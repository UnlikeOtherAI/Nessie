import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SignatureDesign, SignatureOverview } from '@nessie/schemas'
import {
  renderSignatureDesign, renderSignatureDetails, renderSignatureDetailPictures, signatureDesignAttachmentIds,
  signaturePreviewLinks, type SignaturePicture,
} from '@nessie/schemas/email-signature-render'

import { getBaseUrl } from '../../../lib/api-client'
import { attachmentPath } from '../../../lib/uploads'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { useAuthedImage } from '../../shared/AuthedAttachmentImage'
import { EmailHtmlFrame } from '../mailbox/EmailHtmlFrame'
import type { SignatureIdentity } from './signature-preview'

const PreviewAttachment = ({ id, onPicture }: {
  id: string; onPicture: (id: string, picture: SignaturePicture | null) => void
}) => {
  const { url } = useAuthedImage(attachmentPath(id), useOptionalAuthSession()?.token ?? null)
  useEffect(() => {
    if (!url) return undefined
    const image = new Image()
    image.onload = () => onPicture(id, { src: url, width: image.naturalWidth, height: image.naturalHeight })
    image.src = url
    return () => {
      image.onload = null
      onPicture(id, null)
    }
  }, [id, url, onPicture])
  return null
}

export type SignaturePreviewContentProps = {
  bodyMarkdown: string
  design?: SignatureDesign | null
  images?: SignatureOverview['images']
  framed?: boolean
  identity: SignatureIdentity
  maxWidth?: number
}

export function signaturePreviewHtml(
  { bodyMarkdown, design, images, identity }: SignaturePreviewContentProps,
  draftPictures: Record<string, SignaturePicture> = {},
) {
  const published = new Map(images?.map((image) => [image.attachmentId, {
    src: image.publicUrl ?? `${getBaseUrl()}/api/email-signature/images/${image.imageId}`,
    width: image.width, height: image.height,
  }]))
  const picture = (id: string) => published.get(id) ?? draftPictures[id]
  const details = renderSignatureDetailPictures(renderSignatureDetails(bodyMarkdown,
    { ...identity.values, FULL_NAME: identity.fullName, EMAIL: identity.email }), picture, Boolean(design))
  const html = design ? renderSignatureDesign(design, details, picture).html : details.trim()

  return { published, html }
}

export default function SignaturePreviewContent({
  bodyMarkdown, design, images, framed = true, identity, maxWidth,
}: SignaturePreviewContentProps) {
  const { t } = useTranslation('emailSignatures')
  const [draftPictures, setDraftPictures] = useState<Record<string, SignaturePicture>>({})
  const onPicture = useCallback((id: string, picture: SignaturePicture | null) => {
    setDraftPictures((prior) => {
      const next = { ...prior }
      if (picture) next[id] = picture
      else delete next[id]
      return next
    })
  }, [])
  const { published, html } = signaturePreviewHtml({ design, bodyMarkdown, images, identity }, draftPictures)

  return (
    <>
      {signatureDesignAttachmentIds(bodyMarkdown, design).filter((id) => !published.has(id)).map((id) => (
        <PreviewAttachment id={id} key={id} onPicture={onPicture} />
      ))}
      {html ? (
        <div className={framed ? 'rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-3' : 'min-w-0'}
          style={maxWidth ? { maxWidth } : undefined}>
          <EmailHtmlFrame html={signaturePreviewLinks(html)} imagesLoaded title={t('panel.previewTitle')} />
        </div>
      ) : <p className="text-sm text-[color:var(--tx3)]">{t('preview.empty')}</p>}
    </>
  )
}
