import {
  FINANCE_INVOICE_LOGO_MAX_BYTES,
  FinanceInvoiceLogoSchema,
  type FinanceInvoiceAppearance,
  type FinanceInvoiceLocale,
  type FinanceInvoiceLogo,
} from '@nessie/schemas/finance-invoice-appearance'
import type { EuUkCountryCode } from '@nessie/schemas/finance-entities'
import type { FinanceCurrency } from '@nessie/schemas'
import { FINANCE_NATIVE_API_BASE as Base } from '@nessie/schemas/finance-native-transport'
import { createApiResponseSchema } from '@nessie/schemas'
import { getBaseUrl } from '../../lib/api-client'
import { assertCurrentTeamContent, readTeamContentContext, type TeamContentContext } from '../../lib/team-content-context'
import { saveDownloadBlob } from '../../lib/uploads'

export type LogoUploadFailureCode =
  | 'too_large'
  | 'unsupported_format'
  | 'invalid_dimensions'
  | 'corrupt_image'
  | 'denied'
  | 'unavailable'

export class InvoiceLogoUploadError extends Error {
  constructor(readonly code: LogoUploadFailureCode, message?: string) {
    super(message ?? code)
    this.name = 'InvoiceLogoUploadError'
  }
}

const mapLogoErrorCode = (status: number, serverCode?: string): LogoUploadFailureCode => {
  if (status === 401 || status === 403) return 'denied'
  if (status === 413 || serverCode === 'FINANCE_LOGO_TOO_LARGE' || serverCode === 'STORAGE_QUOTA_EXCEEDED') {
    return 'too_large'
  }
  if (serverCode === 'FINANCE_LOGO_UNSUPPORTED_FORMAT') return 'unsupported_format'
  if (serverCode === 'FINANCE_LOGO_INVALID_DIMENSIONS') return 'invalid_dimensions'
  if (serverCode === 'FINANCE_LOGO_CORRUPT_IMAGE') return 'corrupt_image'
  return 'unavailable'
}

export async function uploadInvoiceLogo(
  file: File,
  options: { entityId?: string | null; token: string | null },
): Promise<FinanceInvoiceLogo> {
  if (file.size === 0) throw new InvoiceLogoUploadError('unsupported_format')
  if (file.size > FINANCE_INVOICE_LOGO_MAX_BYTES) throw new InvoiceLogoUploadError('too_large')
  const context = readTeamContentContext()
  const form = new FormData()
  form.append('file', file)
  const headers = new Headers()
  if (options.token) headers.set('authorization', `Bearer ${options.token}`)
  const query = options.entityId ? '?' + new URLSearchParams({ entityId: options.entityId }).toString() : ''
  const response = await fetch(`${getBaseUrl()}${Base}/issuer/logo${query}`, {
    method: 'POST',
    body: form,
    headers,
    signal: context.signal,
  })
  assertCurrentTeamContent(context)
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null
    throw new InvoiceLogoUploadError(
      mapLogoErrorCode(response.status, payload?.error?.code),
      payload?.error?.message,
    )
  }
  const parsed = createApiResponseSchema(FinanceInvoiceLogoSchema).parse(await response.json())
  assertCurrentTeamContent(context)
  return parsed.data
}

export async function fetchInvoiceLogoBlobUrl(
  attachmentId: string,
  options: { entityId?: string | null; token: string | null; signal?: AbortSignal },
): Promise<string | null> {
  const headers = new Headers()
  if (options.token) headers.set('authorization', `Bearer ${options.token}`)
  const query = options.entityId ? '?' + new URLSearchParams({ entityId: options.entityId }).toString() : ''
  const response = await fetch(`${getBaseUrl()}${Base}/issuer/logo/${encodeURIComponent(attachmentId)}${query}`, {
    headers,
    signal: options.signal,
  })
  if (!response.ok) return null
  const blob = await response.blob()
  if (!blob.type.startsWith('image/')) return null
  return URL.createObjectURL(blob)
}

export type SampleInvoicePreviewInput = {
  countryCode: EuUkCountryCode
  currency?: FinanceCurrency
  locale?: FinanceInvoiceLocale
  legalName?: string
  address?: {
    lines?: string[]
    locality?: string
    region?: string
    postalCode?: string
    countryCode?: EuUkCountryCode
  }
  registrations?: Array<{ scheme: string; value: string }>
  taxRegistrations?: Array<{ scheme: string; value: string }>
  issuerContact?: string
  taxTreatment?: 'domestic_standard' | 'reduced' | 'zero' | 'exempt' | 'non_registered_domestic' | 'reverse_charge' | 'out_of_scope'
  legalForm?: string
  appearance?: FinanceInvoiceAppearance | null
}

export async function downloadSampleInvoicePdf(
  payload: SampleInvoicePreviewInput,
  options: {
    entityId?: string | null
    token: string | null
    context: TeamContentContext
    canUse: () => boolean
  },
): Promise<void> {
  assertCurrentTeamContent(options.context)
  const headers = new Headers({ 'content-type': 'application/json' })
  if (options.token) headers.set('authorization', `Bearer ${options.token}`)
  const query = options.entityId ? '?' + new URLSearchParams({ entityId: options.entityId }).toString() : ''
  const response = await fetch(`${getBaseUrl()}${Base}/issuer/preview${query}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...payload, format: 'pdf' }),
    signal: options.context.signal,
  })
  assertCurrentTeamContent(options.context)
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new Error(err?.error?.message || `${response.status} ${response.statusText}`)
  }
  const blob = await response.blob()
  if (!options.canUse()) return
  await saveDownloadBlob(
    new Blob([blob], { type: 'application/pdf' }),
    `sample-invoice-${payload.countryCode.toLowerCase()}.pdf`,
    options.context,
  )
}
