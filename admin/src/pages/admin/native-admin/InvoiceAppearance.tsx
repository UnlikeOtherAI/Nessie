import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useActiveFinanceEntity } from '../../../facades/finance-entities/active-entity'
import { ACCENT_SWATCHES, LOGO_SIZES, PAPER_SIZES, PLACEMENTS, TEMPLATES, useInvoiceStyle }
  from '../../../components/features/finance/native-issuer/IssuerAppearancePanel'
import { SAMPLE_ISSUE_DATE, useInvoicePreview } from '../../../components/features/finance/native-issuer/InvoiceLivePreview'
import type { IssuerEditor } from '../../../components/features/finance/native-issuer/IssuerFields'
import { previewLocaleWords } from '../../../components/features/finance/native-issuer/preview-locales'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { pick, textField } from './AdminFields'
import { readAdminFile } from './AdminFile'

type Style = ReturnType<typeof useInvoiceStyle>

function useLogoThumbnail(url: string | null) {
  const [image, setImage] = useState<{ src: string; data: string }>()
  useEffect(() => {
    if (!url) return
    const logo = new Image()
    logo.onload = () => {
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')
      if (!context || !logo.naturalWidth || !logo.naturalHeight) return
      const scale = Math.min(160 / logo.naturalWidth, 160 / logo.naturalHeight)
      canvas.width = canvas.height = 160
      const width = scale * logo.naturalWidth
      const height = scale * logo.naturalHeight
      context.drawImage(logo, (160 - width) / 2, (160 - height) / 2, width, height)
      setImage({ src: url, data: canvas.toDataURL().split(',')[1] ?? '' })
    }
    logo.src = url
    return () => { logo.onload = null }
  }, [url])
  return image?.src === url ? image.data : undefined
}

export function InvoiceAppearance({ frame, editor, footer }: {
  frame: AccountFrame; editor: IssuerEditor; footer: AdminItem[]
}) {
  const { activeEntityId: entityId } = useActiveFinanceEntity()
  const style = useInvoiceStyle({ editor, entityId })
  const { form, t, disabled, defaultLocale, orderedLocales } = style
  const [panel, show] = useState<'preview' | 'upload'>()
  const [preset, choose] = useState(0)
  const logo = useLogoThumbnail(style.logoUrl)
  const label = (key: string) => t('appearance.' + key)
  const items: AdminItem[] = [...frame.items, { id: 'preview', kind: 'button', label: label('previewTitle'),
    run: () => show('preview') }, { id: 'logo', kind: 'row', label: label('logoTitle'), detail: label('logoHint') }]
  const select = <T extends string>(key: string, value: string, choices: readonly T[], group: string,
    change: (next: T) => void) => {
    const name = (id: string) => group ? label(group + '.' + id) : id
    if (disabled) items.push({ id: key, kind: 'row', label: label(key), detail: name(value) })
    else items.push(pick(key, label(key), value, choices.map(id => ({ value: id, label: name(id) })), change))
  }
  if (logo && form.logo) items.push({ id: 'logo-image', kind: 'imagePreview', label: label('logoAlt'), value: logo })
  if (form.logo) items.push({ id: 'logo-size', kind: 'row', label: t('appearance.logoMeta', {
    width: form.logo.width, height: form.logo.height, kb: Math.max(1, Math.round(form.logo.byteLength / 1024)),
  }) })
  else items.push({ id: 'no-logo', kind: 'row', label: label('noLogo') })
  if (!disabled) {
    items.push({ id: 'upload', kind: 'button', label: label(form.logo ? 'replaceLogo' : 'uploadLogo'),
      run: () => show('upload') })
    if (form.logo) items.push({ id: 'remove-logo', kind: 'button', label: label('removeLogo'),
      danger: true, run: () => editor.change('logo', null) })
  }
  select('logoPlacement', form.logoPlacement, PLACEMENTS, 'placements', next => editor.change('logoPlacement', next))
  select('logoSize', form.logoSize, LOGO_SIZES, 'sizes', next => editor.change('logoSize', next))
  items.push({ id: 'layout', kind: 'row', label: label('layoutTitle'), detail: label('layoutHint') })
  select('template', form.template, TEMPLATES, 'templates', next => editor.change('template', next))
  select('paperSize', form.paperSize, PAPER_SIZES, '', next => editor.change('paperSize', next))
  if (!disabled) items.push(pick('palette', label('accentColor'), form.accentColor,
    ACCENT_SWATCHES.map(value => ({ value, label: value })),
    color => { choose(preset + 1); editor.change('accentColor', color) }))
  items.push(textField('accent-' + preset, label('accentColor'), form.accentColor,
    value => editor.change('accentColor', value), { limit: 7, disabled,
      error: editor.errors.accentColor ? t('invalidField') : undefined }))
  const localeName = (code: typeof defaultLocale) => previewLocaleWords(code).nativeName + ' (' + code + ')'
  const locales = [{ value: '', label: t('appearance.localeDefault', { locale: localeName(defaultLocale) }) },
    ...orderedLocales.map(value => ({ value, label: localeName(value) }))]
  if (disabled) items.push({ id: 'locale', kind: 'row', label: label('documentLocale'),
    detail: locales.find(option => option.value === form.documentLocale)?.label })
  else items.push(pick('locale', label('documentLocale'), form.documentLocale, locales,
    value => editor.change('documentLocale', value)))
  for (const key of ['showLineNumbers', 'showDiscountColumn', 'showPaymentDetails'] as const) {
    items.push({ id: key, kind: 'switchRow', label: label(key), checked: form[key],
      run: disabled ? undefined : () => editor.change(key, !form[key]) })
  }
  items.push({ id: 'payment', kind: 'row', label: label('paymentDetails'), detail: label('paymentHint') })
  for (const key of ['bankAccountHolder', 'bankName', 'iban', 'bic', 'ukSortCode', 'ukAccountNumber', 'czAccountNumber',
    'paymentReferencePrefix', 'defaultDueDays', 'paymentInstructions', 'defaultTerms', 'headerNote', 'footerNote'] as const) {
    if ((key === 'ukSortCode' || key === 'ukAccountNumber') && form.country !== 'GB'
      && !form.ukSortCode && !form.ukAccountNumber) continue
    if (key === 'czAccountNumber' && form.country !== 'CZ' && !form.czAccountNumber) continue
    items.push(textField(key, t('fields.' + key), form[key], value => editor.change(key, value), {
      disabled, error: editor.errors[key] ? t('invalidField') : undefined,
      kind: ['paymentInstructions', 'defaultTerms', 'footerNote'].includes(key) ? 'area' : 'field',
    }))
  }
  const next = { ...frame, items: [...items, ...footer] }
  if (panel === 'preview') return <Preview frame={next} editor={editor} logo={logo} close={() => show(undefined)} />
  if (panel === 'upload' && !disabled) return <Logo frame={next} style={style} close={() => show(undefined)} />
  return <AdminContent {...next} />
}

function Logo({ frame, style, close }: { frame: AccountFrame; style: Style; close: () => void }) {
  const { t, form, uploading, uploadError, handleFileChange } = style
  const { t: common } = useTranslation('common')
  const [attempt, read] = useState<string>()
  const [picked, pickFile] = useState(false)
  const [invalid, fail] = useState(false)
  const busy = uploading || !!attempt
  const cancel = () => { if (!busy) close() }
  const title = t(form.logo ? 'appearance.replaceLogo' : 'appearance.uploadLogo')
  const message = t('appearance.logoErrors.unsupported_format')
  const items: AdminItem[] = [
    { id: 'file', kind: 'invoiceLogo', label: title, detail: t('appearance.logoHint'), disabled: busy,
      selected: attempt, error: message, run: receipt => {
        if (!receipt || typeof receipt !== 'object') return
        if ('picked' in receipt && !busy) { pickFile(receipt.picked === true); fail(false) }
        if (!attempt || !('attempt' in receipt) || receipt.attempt !== attempt) return
        read(undefined)
        const file = readAdminFile(receipt, 'invoiceLogo')
        if (!file) { fail(true); return }
        void handleFileChange(file).then(ok => { if (ok) close() })
      } },
  ]
  if (invalid || uploadError) items.push({ id: 'error', kind: 'notice', tone: 'danger',
    label: invalid ? message : uploadError })
  items.push({ id: 'send', kind: 'button', primary: true, label: title, disabled: busy || !picked,
    run: () => read(crypto.randomUUID()) },
  { id: 'cancel', kind: 'button', label: common('cancel'), disabled: busy, run: cancel })
  return <AdminContent {...frame} sheet={{ title, items, close: cancel }} />
}

function Preview({ frame, editor, logo, close }: {
  frame: AccountFrame; editor: IssuerEditor; logo?: string; close: () => void
}) {
  const { activeEntityId: entityId } = useActiveFinanceEntity()
  const form = editor.draft.draft.form
  const { t, spec, w, vatRegistered, vatRate, net, tax, gross, formatAmount, sampleDueDate,
    statements, addressParts, issuerIds, downloading, downloadError, handleDownloadSample } =
    useInvoicePreview({ form, entityId, canUse: () => Boolean(editor.canDisplay) })
  const title = t('appearance.previewTitle')
  const items: AdminItem[] = [{ id: 'preview-meta', kind: 'row', label: w.invoice,
    detail: t('appearance.previewMeta', { paper: form.paperSize, country: spec.countryCode }) },
  { id: 'pdf', kind: 'button', label: t('appearance.downloadSamplePdf'), primary: true, disabled: downloading,
    run: () => void handleDownloadSample() }]
  if (downloadError) items.push({ id: 'failure', kind: 'notice', tone: 'danger', label: downloadError })
  if (form.logo && logo) items.push({ id: 'picture', kind: 'imagePreview', label: t('appearance.logoAlt'), value: logo })
  items.push({ id: 'business', kind: 'row',
    label: form.legalName.trim() || t('appearance.sampleBusinessName', { country: spec.countryName }),
    detail: [form.tradingName, addressParts.join(', '), issuerIds.join(' · '), form.headerNote].filter(Boolean).join('\n') },
  { id: 'customer', kind: 'row', label: w.billTo, detail: t('appearance.sampleCustomerName') + '\n'
    + t('appearance.sampleCustomerAddress', { country: spec.countryCode }) },
  { id: 'issue', kind: 'row', label: w.issueDate, detail: SAMPLE_ISSUE_DATE },
  { id: 'due', kind: 'row', label: w.dueDate, detail: sampleDueDate },
  { id: 'line-1', kind: 'row', label: (form.showLineNumbers ? '1 · ' : '') + w.line1,
    detail: ['10 × ' + formatAmount(120), form.showDiscountColumn && '0%', formatAmount(1200)].filter(Boolean).join(' · ') },
  { id: 'line-2', kind: 'row', label: (form.showLineNumbers ? '2 · ' : '') + w.line2,
    detail: ['1 × ' + formatAmount(450), '5%', formatAmount(427.5)].join(' · ') },
  { id: 'net', kind: 'row', label: w.net, detail: formatAmount(net) })
  if (vatRegistered) items.push({ id: 'tax', kind: 'row', label: w.vat + ' (' + vatRate + '%)', detail: formatAmount(tax) })
  items.push({ id: 'total', kind: 'row', label: w.total, detail: formatAmount(gross) })
  const payment = [form.bankAccountHolder, form.bankName, form.iban, form.bic, form.ukSortCode,
    form.ukAccountNumber, form.czAccountNumber, form.paymentInstructions].filter(Boolean)
  if (form.showPaymentDetails && payment.length) items.push({ id: 'payment', kind: 'row', label: w.paymentDetails,
    detail: payment.join('\n') })
  if (statements.length || form.footerNote) items.push({ id: 'footer', kind: 'row',
    label: [...statements, form.footerNote].filter(Boolean).join('\n') })
  return <AdminContent {...frame} sheet={{ title, items, close }} />
}
