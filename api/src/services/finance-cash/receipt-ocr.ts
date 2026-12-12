import { PDFDocument } from 'pdf-lib'
import { isHostAllowedForResidency, type ModelResidency } from '@nessie/schemas'
import type { LedgerIdentityService } from '@nessie/runtime'

const MAX_PIXELS = 25_000_000
const validDimensions = (width: number, height: number) =>
  width > 0 && height > 0 && width * height <= MAX_PIXELS

/** Ledger confirms current signed access and reserves credits on dispatch. */
export const receiptOcrAvailable = (residency: ModelResidency, ledgerIdentity: LedgerIdentityService | null,
  hasSignedHuman: boolean): boolean => Boolean(ledgerIdentity && hasSignedHuman
    && process.env.LEDGER_PUBLIC_URL && process.env.LEDGER_PROXY_TOKEN
    && isHostAllowedForResidency(residency, 'mistral-ocr'))

/** Reuse the approved one-page PDF OCR protocol with no public file link. */
export async function receiptPhotoPdf(bytes: Buffer, mime: 'image/png' | 'image/jpeg'): Promise<Buffer> {
  // PNG embedding decodes pixels. Check the header before allocating them.
  if (mime === 'image/png' && (bytes.length < 24 || bytes.subarray(12, 16).toString() !== 'IHDR'
    || !validDimensions(bytes.readUInt32BE(16), bytes.readUInt32BE(20)))) throw new Error('Invalid receipt image')
  const pdf = await PDFDocument.create()
  const image = mime === 'image/png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes)
  if (!validDimensions(image.width, image.height)) throw new Error('Invalid receipt image')
  const size = image.scale(720 / Math.max(image.width, image.height))
  const page = pdf.addPage([size.width, size.height])
  page.drawImage(image, { x: 0, y: 0, ...size })
  return Buffer.from(await pdf.save())
}
