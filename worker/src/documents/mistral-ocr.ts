import { createHash } from 'node:crypto'
import { completeLedgerAttribution, type LedgerAttribution, type LedgerIdentityService } from '@nessie/runtime'
import { safeFetch, type PinnedFetch, type ResolveHost } from '@nessie/runtime/url-safety'
import { z } from 'zod'
import type { DocumentOcr } from './pdf-extraction.js'

export const DOCUMENT_OCR_MODEL = 'mistral-ocr-4-1'
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024
const OCR_BATCH_PAGES = 50
const OcrResponse = z.object({
  pages: z.array(z.object({ index: z.number().int().min(0).max(999), markdown: z.string() })).min(1).max(1_000),
})

export type DocumentOcrOptions = {
  attribution: LedgerAttribution
  ledgerIdentity: LedgerIdentityService | null | undefined
  toolCallId: string
  signal?: AbortSignal
  env?: NodeJS.ProcessEnv
  fetchImpl?: PinnedFetch
  resolveHost?: ResolveHost
}

const responseJson = async (response: Response): Promise<unknown> => {
  if (!response.body) throw new Error('Document OCR returned an empty response.')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_RESPONSE_BYTES) throw new Error('Document OCR response exceeds the extraction limit.')
      chunks.push(value)
    }
  } finally {
    await reader.cancel()
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
}

/** The product's signed Ledger proxy owns credentials, admission and page metering. */
export const createDocumentOcr = (options: DocumentOcrOptions): DocumentOcr => async (bytes, pageIndexes) => {
  const env = options.env ?? process.env
  if (!env.LEDGER_PUBLIC_URL || !env.LEDGER_PROXY_TOKEN || !options.ledgerIdentity || !options.toolCallId) {
    throw new Error('Scanned document reading requires the configured Ledger OCR service and signing identity.')
  }
  const base = new URL(env.LEDGER_PUBLIC_URL)
  if (!['https:', 'http:'].includes(base.protocol)) throw new Error('Invalid Ledger OCR URL.')
  const endpoint = new URL('/v1/mistral-ocr/ocr', base.origin)
  const pages = pageIndexes === undefined ? undefined : [...new Set(pageIndexes)].sort((a, b) => a - b)
  if (pages?.some(page => !Number.isInteger(page) || page < 0 || page > 999)) {
    throw new Error('Invalid document OCR page range.')
  }
  const batches = pages === undefined ? [undefined]
    : Array.from({ length: Math.ceil(pages.length / OCR_BATCH_PAGES) }, (_, index) =>
      pages.slice(index * OCR_BATCH_PAGES, (index + 1) * OCR_BATCH_PAGES))
  const output = new Map<number, string>()
  for (const batch of batches) {
    const digest = createHash('sha256').update(bytes).update(JSON.stringify(batch) ?? 'all').digest('hex')
    const toolCallId = `${options.toolCallId}:${digest.slice(0, 16)}`
    const identity = await options.ledgerIdentity.requestHeaders(
      completeLedgerAttribution({ ...options.attribution, toolCallId }), { toolCallId, requireUoaIdentity: true },
    )
    const headers = new Headers({
      Authorization: `Bearer ${env.LEDGER_PROXY_TOKEN}`,
      'Content-Type': 'application/json',
    })
    for (const [name, value] of Object.entries(identity)) {
      if (!['x-nessie-context', 'x-uoa-delegation'].includes(name.toLowerCase()) || !value.trim()) {
        throw new Error('Ledger OCR signing identity returned an unexpected header.')
      }
      headers.set(name, value)
    }
    if (!headers.has('x-nessie-context') || !headers.has('x-uoa-delegation')) {
      throw new Error('Document OCR requires signed user and team attribution.')
    }
    const timeout = AbortSignal.timeout(90_000)
    const response = await safeFetch(endpoint, {
      method: 'POST', headers, redirect: 'error',
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      body: JSON.stringify({
        model: DOCUMENT_OCR_MODEL,
        document: { type: 'document_url', document_url: `data:application/pdf;base64,${bytes.toString('base64')}` },
        ...(batch ? { pages: batch } : {}),
        include_image_base64: false,
      }),
    }, { fetchImpl: options.fetchImpl, resolveHost: options.resolveHost, redirectPolicy: 'none' })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(`Document OCR failed (HTTP ${response.status}); retry the document read.`)
    }
    const result = OcrResponse.parse(await responseJson(response))
    if (!batch && result.pages.some((_page, index) => !result.pages.some(page => page.index === index))) {
      throw new Error('Document OCR omitted pages from the full-document receipt.')
    }
    for (const page of result.pages) {
      if ((batch && !batch.includes(page.index)) || output.has(page.index)) {
        throw new Error('Document OCR returned unexpected or duplicate pages.')
      }
      output.set(page.index, page.markdown)
    }
    if (batch?.some(page => !output.has(page))) throw new Error('Document OCR omitted requested pages.')
  }
  return output
}
