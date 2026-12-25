import { DEFAULT_SIGNATURE_DESIGN, EMAIL_MEDIA_LIMITS, SIGNATURE_PICTURE_UPLOAD_MAX_KB,
  type SignatureDesign } from '@nessie/schemas'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import type { AdminItem, AdminSheet, FormValues } from '../../../lib/native-admin-presentation'
import type { useSignatureForm } from '../../../components/features/email-signatures/CompanySignaturePanel'
import { SIGNATURE_STARTS, signatureSample } from '../../../components/features/email-signatures/SignatureDesignGallery'

type Picture = 'logo' | 'banner' | 'inline'
type Model = ReturnType<typeof useSignatureForm>

export function useSignatureAppearance(model: Model, revision: number, refresh: () => void) {
  const { t: common } = useTranslation('common')
  const { t, disabled, setDraft, configured, bodyMarkdown } = model
  const [picking, pick] = useState<Picture>()
  const [attempt, upload] = useState<string>()
  const [failed, fail] = useState(false)
  const instance = useId()
  const design = model.design ?? DEFAULT_SIGNATURE_DESIGN
  const { logo, banner } = design
  const items: AdminItem[] = []
  const change = (patch: Partial<SignatureDesign>) => setDraft(current => ({
    ...current, design: { ...(current.design ?? design), ...patch },
  }))
  const field = (key: string, label: string, value: string, limit: number, write: (value: string) => void) => {
    const id = key + instance + '-' + revision
    items.push({ id, form: id, kind: key === 'fine' ? 'area' : 'field', label, value, limit,
      disabled, run: (input: FormValues) => write(input[id]!) })
  }
  const label = (kind: Picture) => kind === 'inline' ? common('attachmentImage.image') : t(`design.${kind}`)
  const picture = (kind: Picture) => {
    const present = kind !== 'inline' && design[kind]
    const picture = label(kind)
    items.push({ id: 'upload-' + kind, kind: 'button', disabled,
      label: t(present ? 'design.replacePicture' : 'design.uploadPicture', { picture }),
      run: () => { fail(false); pick(kind) } })
    if (present) items.push({ id: 'remove-' + kind, kind: 'button', disabled,
      label: t('design.removePicture', { picture }), run: () => { change({ [kind]: null }); refresh() } })
  }
  if (!disabled && configured) items.push({ id: 'gallery', kind: 'button', label: t('design.change'),
    run: () => model.setChangingDesign(!model.changingDesign) })
  if (model.showGallery && !disabled) items.push({ id: 'design', kind: 'select', label: t('design.start'), selected: '',
    choices: SIGNATURE_STARTS.map(({ id, ...option }) => ({
      id, label: t(id === 'banner' ? 'design.withBanner' : `design.${id}`), run: () => {
        setDraft(current => ({ ...current, design: { ...(current.design ?? design), ...option },
          bodyMarkdown: configured || bodyMarkdown.trim() ? bodyMarkdown : signatureSample(id) }))
        model.setChangingDesign(false)
        refresh()
      },
    })) })
  picture('inline')
  if (!disabled) items.push({ id: 'layout', kind: 'select', label: t('design.layout'), selected: design.layout,
    choices: (['stacked', 'sideBySide'] as const).map(id => ({
      id, label: t(`design.${id}`), run: () => change({ layout: id }),
    })) })
  items.push({ id: 'accent', kind: 'switchRow', label: t('design.accent'), checked: design.accentColor !== null,
    run: disabled ? undefined : () => {
      change({ accentColor: design.accentColor === null ? '#285d9a' : null })
      refresh()
    } })
  if (design.accentColor !== null) items.push({ id: 'color', kind: 'colour', label: t('design.accent'),
    value: design.accentColor, disabled, run: accentColor => change({ accentColor }) })
  items.push({ id: 'divider', kind: 'switchRow', label: t('design.divider'), checked: design.divider,
    run: disabled ? undefined : () => change({ divider: !design.divider }) })
  picture('logo')
  if (logo) {
    field('width', t('design.logoWidth'), String(logo.width || ''), 3,
      width => change({ logo: { ...logo, width: Number(width) || 0 } }))
    field('logo-link', t('design.logoLink'), logo.link ?? '', EMAIL_MEDIA_LIMITS.linkCharacters,
      link => change({ logo: { ...logo, link: link || null } }))
  }
  picture('banner')
  if (banner) {
    field('banner-link', t('design.bannerLink'), banner.link ?? '', EMAIL_MEDIA_LIMITS.linkCharacters,
      link => change({ banner: { ...banner, link: link || null } }))
    field('description', t('design.bannerDescription'), banner.description, EMAIL_MEDIA_LIMITS.descriptionCharacters,
      description => change({ banner: { ...banner, description } }))
  }
  field('fine', t('design.smallPrint'), design.smallPrint, 2000, smallPrint => change({ smallPrint }))
  if (!picking || disabled) return { items }
  const title = label(picking)
  const close = () => { if (!attempt) pick(undefined) }
  const complete = (attachmentId: string) => {
    if (picking === 'logo') change({ logo: { width: 120, link: null, ...logo, attachmentId } })
    else if (picking === 'banner') change({ banner: { link: null, description: '', ...banner, attachmentId } })
    else setDraft(current => ({ ...current,
      bodyMarkdown: [bodyMarkdown, '![](/api/attachments/' + attachmentId + ')'].filter(Boolean).join('\n') }))
    refresh()
    pick(undefined)
  }
  const body: AdminItem[] = [{ id: 'pick-' + picking, kind: 'signatureImage', selected: attempt,
    label: attempt ? t('design.uploading') : t('design.uploadPicture', { picture: title }),
    detail: t('design.pictureTooLarge', { max: SIGNATURE_PICTURE_UPLOAD_MAX_KB }),
    disabled: Boolean(attempt), error: t('design.uploadError'), run: receipt => {
      if (!receipt || typeof receipt !== 'object') return
      if ('picked' in receipt && !attempt) {
        fail(false)
        if (receipt.picked === true) upload(crypto.randomUUID())
      } else if (attempt && 'attempt' in receipt && receipt.attempt === attempt) {
        upload(undefined)
        const result = z.object({ attachmentId: z.string().uuid() }).safeParse(receipt)
        if (result.success) complete(result.data.attachmentId)
        else fail(true)
      }
    } }]
  if (failed) body.push({ id: 'error', kind: 'notice', tone: 'danger', label: t('design.uploadError') },
    { id: 'retry', kind: 'button', label: common('retry'), run: () => { fail(false); upload(crypto.randomUUID()) } })
  body.push({ id: 'cancel', kind: 'button', label: common('cancel'), disabled: Boolean(attempt), run: close })
  const sheet: AdminSheet = { title, items: body, close }
  return { items, sheet }
}
