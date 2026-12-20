import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { PDFDocument } from 'pdf-lib'
import {
  FINANCE_INVOICE_LOGO_MAX_BYTES,
  FINANCE_INVOICE_LOGO_MAX_PX,
  FINANCE_INVOICE_LOGO_MIN_PX,
  type FinanceInvoiceLogo,
} from '@nessie/schemas/finance-invoice-appearance'

export type ValidatedLogoBytes = {
  bytes: Buffer
  mimeType: 'image/png' | 'image/jpeg'
  width: number
  height: number
  byteLength: number
  sha256: string
}

export class FinanceInvoiceLogoError extends Error {
  constructor(
    readonly code: 'too_large' | 'unsupported_format' | 'invalid_dimensions' | 'corrupt_image' | 'not_found' | 'integrity_mismatch',
    message?: string,
  ) {
    super(message ?? code)
    this.name = 'FinanceInvoiceLogoError'
  }
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function parsePngDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_MAGIC)) return null
  if (bytes.subarray(12, 16).toString('ascii') !== 'IHDR') return null
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  return { width, height }
}

function parseJpegDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null
  let offset = 2
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
    if (offset >= bytes.length) return null
    const marker = bytes[offset]!
    offset += 1
    if (marker === 0xd9 || marker === 0xda) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > bytes.length) return null
    const length = bytes.readUInt16BE(offset)
    if (length < 2 || offset + length > bytes.length) return null
    const isSof = (marker >= 0xc0 && marker <= 0xc3)
      || (marker >= 0xc5 && marker <= 0xc7)
      || (marker >= 0xc9 && marker <= 0xcb)
      || (marker >= 0xcd && marker <= 0xcf)
    if (isSof) {
      if (length < 7) return null
      const height = bytes.readUInt16BE(offset + 3)
      const width = bytes.readUInt16BE(offset + 5)
      return { width, height }
    }
    offset += length
  }
  return null
}

/**
 * Inspect raw bytes strictly via magic headers + pdf-lib embed verification.
 * Never trusts client-declared MIME types or filenames; rejects SVG/GIF/WebP/polyglots.
 */
export async function inspectInvoiceLogoBytes(bytes: Buffer): Promise<ValidatedLogoBytes> {
  if (bytes.length === 0) throw new FinanceInvoiceLogoError('unsupported_format', 'Logo file is empty')
  if (bytes.length > FINANCE_INVOICE_LOGO_MAX_BYTES) {
    throw new FinanceInvoiceLogoError('too_large', 'Logo file exceeds 2 MiB limit')
  }
  let mimeType: 'image/png' | 'image/jpeg'
  let dimensions: { width: number; height: number } | null = null
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_MAGIC)) {
    mimeType = 'image/png'
    dimensions = parsePngDimensions(bytes)
  } else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    mimeType = 'image/jpeg'
    dimensions = parseJpegDimensions(bytes)
  } else {
    throw new FinanceInvoiceLogoError('unsupported_format', 'Logo must be a valid PNG or JPEG image')
  }
  if (!dimensions) throw new FinanceInvoiceLogoError('corrupt_image', 'Unable to read image dimensions')
  const { width, height } = dimensions
  if (
    width < FINANCE_INVOICE_LOGO_MIN_PX || height < FINANCE_INVOICE_LOGO_MIN_PX
    || width > FINANCE_INVOICE_LOGO_MAX_PX || height > FINANCE_INVOICE_LOGO_MAX_PX
  ) {
    throw new FinanceInvoiceLogoError(
      'invalid_dimensions',
      `Logo dimensions must be between ${FINANCE_INVOICE_LOGO_MIN_PX}px and ${FINANCE_INVOICE_LOGO_MAX_PX}px`,
    )
  }
  try {
    const probe = await PDFDocument.create()
    if (mimeType === 'image/png') await probe.embedPng(bytes)
    else await probe.embedJpg(bytes)
  } catch {
    throw new FinanceInvoiceLogoError('corrupt_image', 'Image could not be decoded for PDF embedding')
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  return { bytes, mimeType, width, height, byteLength: bytes.length, sha256 }
}

async function readBoundedStream(stream: NodeJS.ReadableStream, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    total += buf.length
    if (total > limit) throw new FinanceInvoiceLogoError('too_large')
    chunks.push(buf)
  }
  return Buffer.concat(chunks, total)
}

/**
 * Load and cryptographically verify a team-owned invoice logo registered in finance_invoice_logos.
 * Enforces tenant/team isolation, logo-purpose binding (no ticket/chat attachment IDOR), and SHA-256 verification.
 */
export async function loadVerifiedInvoiceLogoBytes(
  prisma: PrismaClient,
  fileService: FileService,
  scope: { organizationId: string; teamId: string; entityKey?: string },
  logo: FinanceInvoiceLogo,
): Promise<ValidatedLogoBytes> {
  const record = await prisma.financeInvoiceLogo.findFirst({
    where: {
      attachmentId: logo.attachmentId,
      organizationId: scope.organizationId,
      teamId: scope.teamId,
      ...(scope.entityKey ? { entityKey: scope.entityKey } : {}),
    },
    include: {
      attachment: {
        select: { id: true, storageKey: true, mime: true, sizeBytes: true, contentDigest: true, removedAt: true },
      },
    },
  })
  if (!record || !record.attachment || record.attachment.removedAt) {
    throw new FinanceInvoiceLogoError('not_found')
  }
  const attachment = record.attachment
  if (
    record.sha256 !== logo.sha256
    || record.mimeType !== logo.mimeType
    || record.width !== logo.width
    || record.height !== logo.height
    || record.byteLength !== logo.byteLength
    || Number(attachment.sizeBytes) !== logo.byteLength
    || attachment.mime !== logo.mimeType
  ) {
    throw new FinanceInvoiceLogoError('integrity_mismatch')
  }
  if (attachment.contentDigest && attachment.contentDigest !== `sha256:${logo.sha256}`) {
    throw new FinanceInvoiceLogoError('integrity_mismatch')
  }
  const { stream } = await fileService.openStream({
    organizationId: scope.organizationId,
    storageKey: attachment.storageKey,
  })
  const bytes = await readBoundedStream(stream, FINANCE_INVOICE_LOGO_MAX_BYTES)
  const verified = await inspectInvoiceLogoBytes(bytes)
  if (
    verified.sha256 !== logo.sha256
    || verified.mimeType !== logo.mimeType
    || verified.width !== logo.width
    || verified.height !== logo.height
  ) {
    throw new FinanceInvoiceLogoError('integrity_mismatch')
  }
  return verified
}
