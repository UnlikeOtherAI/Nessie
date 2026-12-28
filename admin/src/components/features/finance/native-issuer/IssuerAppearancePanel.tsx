import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  FINANCE_INVOICE_LOCALES,
  type FinanceInvoiceLogoPlacement,
  type FinanceInvoiceLogoSize,
  type FinanceInvoicePaperSize,
  type FinanceInvoiceTemplate,
} from '@nessie/schemas/finance-invoice-appearance'
import {
  defaultInvoiceLocaleForCountry,
  supportedInvoiceLocalesForCountry,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import {
  InvoiceLogoUploadError,
  fetchInvoiceLogoBlobUrl,
  uploadInvoiceLogo,
} from '../../../../facades/finance-native-issuer/branding-api'
import type { useIssuerEditor } from '../../../../facades/finance-native-issuer/useIssuerEditor'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { Button } from '../../../primitives/Button'
import { Checkbox } from '../../../primitives/Checkbox'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { Section } from '../../../shared/PageBody'
import { QueryState } from '../../../shared/QueryState'
import { InvoiceLivePreview } from './InvoiceLivePreview'
import { previewLocaleWords } from './preview-locales'

const TEMPLATES: readonly FinanceInvoiceTemplate[] = ['classic', 'modern', 'minimal', 'executive']
const PLACEMENTS: readonly FinanceInvoiceLogoPlacement[] = ['left', 'center', 'right']
const LOGO_SIZES: readonly FinanceInvoiceLogoSize[] = ['small', 'medium', 'large']
const PAPER_SIZES: readonly FinanceInvoicePaperSize[] = ['A4', 'Letter']
const ACCENT_SWATCHES = ['#152235', '#0F4C81', '#0D6E52', '#7C2D12', '#4C1D95', '#1F2937'] as const

type Props = {
  editor: ReturnType<typeof useIssuerEditor>
  entityId?: string | null
}

/** A failed preview says nothing about whether this entity has a logo. */
function useLogoPreview(attachmentId: string | undefined, entityId: Props['entityId']) {
  const readToken = useOptionalAuthSession()?.readCurrentToken
  const [attempt, retry] = useState(0)
  const request = useMemo(() => ({ attachmentId, entityId, readToken, attempt }),
    [attachmentId, entityId, readToken, attempt])
  const [result, setResult] = useState<{ request: typeof request; url: string | null } | null>(null)
  const url = result?.request === request ? result.url : undefined

  useEffect(() => {
    if (!request.attachmentId) return
    const controller = new AbortController()
    let activeObjectUrl: string | null = null
    void fetchInvoiceLogoBlobUrl(request.attachmentId, {
      entityId: request.entityId ?? null,
      token: request.readToken?.() ?? null,
      signal: controller.signal,
    }).then(url => {
      if (controller.signal.aborted) {
        if (url) URL.revokeObjectURL(url)
        return
      }
      activeObjectUrl = url
      setResult({ request, url })
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ request, url: null })
    })
    return () => {
      controller.abort()
      if (activeObjectUrl) URL.revokeObjectURL(activeObjectUrl)
    }
  }, [request])
  return {
    url: url ?? null,
    isLoading: Boolean(attachmentId) && url === undefined,
    isError: url === null,
    refetch: () => retry(value => value + 1),
    failedToDecode: () => setResult(previous => previous?.request === request ? { request, url: null } : previous),
  }
}

export function IssuerAppearancePanel({ editor, entityId }: Props) {
  const { t } = useTranslation('financeNativeIssuer')
  const readToken = useOptionalAuthSession()?.readCurrentToken
  const form = editor.draft.draft.form
  const disabled = !editor.canConfigure || editor.busy
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const preview = useLogoPreview(form.logo?.attachmentId, entityId)

  const handleFileChange = async (file: File | undefined) => {
    if (!file || disabled) return
    setUploading(true)
    setUploadError('')
    try {
      const uploaded = await uploadInvoiceLogo(file, {
        entityId,
        token: readToken?.() ?? null,
      })
      editor.change('logo', uploaded)
    } catch (error) {
      if (error instanceof InvoiceLogoUploadError) {
        setUploadError(t(`appearance.logoErrors.${error.code}`))
      } else {
        setUploadError(t('appearance.logoErrors.unavailable'))
      }
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const countryLocales = supportedInvoiceLocalesForCountry(form.country)
  const defaultLocale = defaultInvoiceLocaleForCountry(form.country)
  const orderedLocales = [
    ...countryLocales,
    ...FINANCE_INVOICE_LOCALES.filter(locale => !countryLocales.includes(locale)),
  ]

  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,420px)] lg:items-start">
      <div className="grid min-w-0 gap-6">
        <Section title={t('appearance.logoTitle')} description={t('appearance.logoHint')}>
          <div className="flex flex-wrap items-center gap-4">
            {form.logo ? (
              <QueryState query={preview} className="min-w-0 py-2" loadingLabel={t('appearance.logoLoading')}
                errorLabel={t('appearance.logoUnavailable')}>
                {() => (
                  <div className="flex h-16 w-36 items-center justify-center rounded border border-[color:var(--sep)] bg-white p-2">
                    <img src={preview.url ?? undefined} alt={t('appearance.logoAlt')} onError={preview.failedToDecode}
                      className="max-h-full max-w-full object-contain" />
                  </div>
                )}
              </QueryState>
            ) : (
              <div className="flex h-16 w-36 items-center justify-center rounded border border-dashed border-[color:var(--sep)] text-xs text-[color:var(--tx3)]">
                {t('appearance.noLogo')}
              </div>
            )}
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  className="sr-only"
                  id="finance-issuer-logo-upload"
                  disabled={disabled || uploading}
                  onChange={event => { void handleFileChange(event.target.files?.[0]) }}
                />
                <Button
                  className="min-h-11"
                  disabled={disabled}
                  loading={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  variant="secondary"
                >
                  {form.logo ? t('appearance.replaceLogo') : t('appearance.uploadLogo')}
                </Button>
                {form.logo ? (
                  <Button
                    className="min-h-11"
                    disabled={disabled || uploading}
                    onClick={() => editor.change('logo', null)}
                    variant="secondary"
                  >
                    {t('appearance.removeLogo')}
                  </Button>
                ) : null}
              </div>
              {form.logo ? (
                <p className="text-xs text-[color:var(--tx2)]">
                  {t('appearance.logoMeta', {
                    width: form.logo.width,
                    height: form.logo.height,
                    kb: Math.max(1, Math.round(form.logo.byteLength / 1024)),
                  })}
                </p>
              ) : null}
              {uploadError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{uploadError}</p> : null}
            </div>
          </div>
          <div className="grid min-w-0 max-w-3xl gap-4 sm:grid-cols-2">
            <FormField label={t('appearance.logoPlacement')} id="issuer-logo-placement">
              <Select
                className="min-h-11"
                disabled={disabled}
                value={form.logoPlacement}
                onChange={event => editor.change('logoPlacement', event.target.value as FinanceInvoiceLogoPlacement)}
              >
                {PLACEMENTS.map(item => (
                  <option key={item} value={item}>{t(`appearance.placements.${item}`)}</option>
                ))}
              </Select>
            </FormField>
            <FormField label={t('appearance.logoSize')} id="issuer-logo-size">
              <Select
                className="min-h-11"
                disabled={disabled}
                value={form.logoSize}
                onChange={event => editor.change('logoSize', event.target.value as FinanceInvoiceLogoSize)}
              >
                {LOGO_SIZES.map(item => (
                  <option key={item} value={item}>{t(`appearance.sizes.${item}`)}</option>
                ))}
              </Select>
            </FormField>
          </div>
        </Section>

        <Section title={t('appearance.layoutTitle')} description={t('appearance.layoutHint')}>
          <div className="grid min-w-0 max-w-3xl gap-4 sm:grid-cols-2">
            <FormField label={t('appearance.template')} id="issuer-template">
              <Select
                className="min-h-11"
                disabled={disabled}
                value={form.template}
                onChange={event => editor.change('template', event.target.value as FinanceInvoiceTemplate)}
              >
                {TEMPLATES.map(item => (
                  <option key={item} value={item}>{t(`appearance.templates.${item}`)}</option>
                ))}
              </Select>
            </FormField>
            <FormField label={t('appearance.paperSize')} id="issuer-paper-size">
              <Select
                className="min-h-11"
                disabled={disabled}
                value={form.paperSize}
                onChange={event => editor.change('paperSize', event.target.value as FinanceInvoicePaperSize)}
              >
                {PAPER_SIZES.map(item => <option key={item} value={item}>{item}</option>)}
              </Select>
            </FormField>
            <FormField
              label={t('appearance.accentColor')}
              id="issuer-accent-color"
              error={editor.errors.accentColor ? t('invalidField') : undefined}
            >
              <div className="grid gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {ACCENT_SWATCHES.map(color => (
                    <button
                      key={color}
                      type="button"
                      disabled={disabled}
                      aria-label={color}
                      onClick={() => editor.change('accentColor', color)}
                      className="h-8 w-8 rounded-full border-2"
                      style={{
                        backgroundColor: color,
                        borderColor: form.accentColor.toUpperCase() === color.toUpperCase()
                          ? 'var(--tx)' : 'transparent',
                      }}
                    />
                  ))}
                  <Input
                    className="min-h-11 max-w-32"
                    mono
                    maxLength={7}
                    disabled={disabled}
                    value={form.accentColor}
                    onChange={event => editor.change('accentColor', event.target.value)}
                  />
                </div>
              </div>
            </FormField>
            <FormField label={t('appearance.documentLocale')} id="issuer-document-locale">
              <Select
                className="min-h-11"
                disabled={disabled}
                value={form.documentLocale}
                onChange={event => editor.change('documentLocale', event.target.value)}
              >
                <option value="">{t('appearance.localeDefault', { locale: `${previewLocaleWords(defaultLocale).nativeName} (${defaultLocale})` })}</option>
                {orderedLocales.map(locale => (
                  <option key={locale} value={locale}>{`${previewLocaleWords(locale).nativeName} (${locale})`}</option>
                ))}
              </Select>
            </FormField>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Checkbox
              checked={form.showLineNumbers}
              disabled={disabled}
              label={t('appearance.showLineNumbers')}
              onChange={value => editor.change('showLineNumbers', value)}
            />
            <Checkbox
              checked={form.showDiscountColumn}
              disabled={disabled}
              label={t('appearance.showDiscountColumn')}
              onChange={value => editor.change('showDiscountColumn', value)}
            />
            <Checkbox
              checked={form.showPaymentDetails}
              disabled={disabled}
              label={t('appearance.showPaymentDetails')}
              onChange={value => editor.change('showPaymentDetails', value)}
            />
          </div>
        </Section>

        <Section title={t('appearance.paymentDetails')} description={t('appearance.paymentHint')}>
          <div className="grid min-w-0 max-w-3xl gap-4 sm:grid-cols-2">
            <FormField label={t('fields.bankAccountHolder')} error={editor.errors.bankAccountHolder ? t('invalidField') : undefined}>
              <Input className="min-h-11" disabled={disabled} value={form.bankAccountHolder}
                onChange={event => editor.change('bankAccountHolder', event.target.value)} />
            </FormField>
            <FormField label={t('fields.bankName')} error={editor.errors.bankName ? t('invalidField') : undefined}>
              <Input className="min-h-11" disabled={disabled} value={form.bankName}
                onChange={event => editor.change('bankName', event.target.value)} />
            </FormField>
            <FormField label={t('fields.iban')} error={editor.errors.iban ? t('invalidField') : undefined}>
              <Input className="min-h-11" mono disabled={disabled} value={form.iban}
                onChange={event => editor.change('iban', event.target.value)} />
            </FormField>
            <FormField label={t('fields.bic')} error={editor.errors.bic ? t('invalidField') : undefined}>
              <Input className="min-h-11" mono disabled={disabled} value={form.bic}
                onChange={event => editor.change('bic', event.target.value)} />
            </FormField>
            {(form.country === 'GB' || form.ukSortCode || form.ukAccountNumber) ? <>
              <FormField label={t('fields.ukSortCode')} error={editor.errors.ukSortCode ? t('invalidField') : undefined}>
                <Input className="min-h-11" mono disabled={disabled} value={form.ukSortCode}
                  onChange={event => editor.change('ukSortCode', event.target.value)} />
              </FormField>
              <FormField label={t('fields.ukAccountNumber')} error={editor.errors.ukAccountNumber ? t('invalidField') : undefined}>
                <Input className="min-h-11" mono disabled={disabled} value={form.ukAccountNumber}
                  onChange={event => editor.change('ukAccountNumber', event.target.value)} />
              </FormField>
            </> : null}
            {(form.country === 'CZ' || form.czAccountNumber) ? (
              <FormField label={t('fields.czAccountNumber')} error={editor.errors.czAccountNumber ? t('invalidField') : undefined}>
                <Input className="min-h-11" mono disabled={disabled} value={form.czAccountNumber}
                  onChange={event => editor.change('czAccountNumber', event.target.value)} />
              </FormField>
            ) : null}
            <FormField label={t('fields.paymentReferencePrefix')} error={editor.errors.paymentReferencePrefix ? t('invalidField') : undefined}>
              <Input className="min-h-11" disabled={disabled} value={form.paymentReferencePrefix}
                onChange={event => editor.change('paymentReferencePrefix', event.target.value)} />
            </FormField>
            <FormField label={t('fields.defaultDueDays')} error={editor.errors.defaultDueDays ? t('invalidField') : undefined}>
              <Input className="min-h-11 max-w-32" inputMode="numeric" disabled={disabled} value={form.defaultDueDays}
                onChange={event => editor.change('defaultDueDays', event.target.value)} />
            </FormField>
          </div>
          <div className="grid min-w-0 max-w-3xl gap-4">
            <FormField label={t('fields.paymentInstructions')} error={editor.errors.paymentInstructions ? t('invalidField') : undefined}>
              <Textarea disabled={disabled} value={form.paymentInstructions}
                onChange={event => editor.change('paymentInstructions', event.target.value)} />
            </FormField>
            <FormField label={t('fields.defaultTerms')} error={editor.errors.defaultTerms ? t('invalidField') : undefined}>
              <Textarea disabled={disabled} value={form.defaultTerms}
                onChange={event => editor.change('defaultTerms', event.target.value)} />
            </FormField>
            <FormField label={t('fields.headerNote')} error={editor.errors.headerNote ? t('invalidField') : undefined}>
              <Input className="min-h-11" disabled={disabled} value={form.headerNote}
                onChange={event => editor.change('headerNote', event.target.value)} />
            </FormField>
            <FormField label={t('fields.footerNote')} error={editor.errors.footerNote ? t('invalidField') : undefined}>
              <Textarea disabled={disabled} value={form.footerNote}
                onChange={event => editor.change('footerNote', event.target.value)} />
            </FormField>
          </div>
        </Section>
      </div>

      <InvoiceLivePreview
        form={form}
        logoPreviewUrl={preview.url}
        entityId={entityId}
        canUse={() => Boolean(editor.canDisplay)}
      />
    </div>
  )
}
