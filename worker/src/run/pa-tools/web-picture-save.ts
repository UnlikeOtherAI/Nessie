import { Readable } from 'node:stream'

import { attributionFromActorContext, safeFetch } from '@nessie/runtime'

import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveEffectiveUserId } from './access.js'

/*
 * `web_picture_save`: one picture from a public https address, kept through
 * the one FileService as the run's person's upload, exactly as a browser
 * download is (docs/standards/travel-search.md → "Pictures"). The email-media
 * pipeline then publishes it for an email; nothing here makes it public.
 */

const PICTURE_MAX_BYTES = 10 * 1024 * 1024
const PICTURE_TIMEOUT_MS = 20_000

/** The picture formats email accepts, by their first bytes: a server's content type is not proof. */
export const sniffPictureMime = (bytes: Buffer): string | null => {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('latin1'))) return 'image/gif'
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF'
    && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return null
}

const EXTENSION: Record<string, string> = { 'image/gif': 'gif', 'image/jpeg': 'jpg', 'image/png': 'png',
  'image/webp': 'webp' }

const fileName = (name: unknown, url: URL, mime: string): string => {
  const given = typeof name === 'string' ? name : url.pathname.split('/').filter(Boolean).pop() ?? 'picture'
  const base = given.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^\w.-]+/g, '-').slice(0, 80) || 'picture'
  return `${base}.${EXTENSION[mime]}`
}

const readBounded = async (body: ReadableStream<Uint8Array> | null): Promise<Buffer> => {
  if (!body) throw new Error('Not saved: the address sent no picture.')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of Readable.fromWeb(body as import('node:stream/web').ReadableStream<Uint8Array>)) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += bytes.length
    if (size > PICTURE_MAX_BYTES) throw new Error('Not saved: the picture is larger than 10 MiB.')
    chunks.push(bytes)
  }
  return Buffer.concat(chunks)
}

export const runWebPictureSaveTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  let url: URL
  try {
    url = new URL(String(args.url ?? ''))
  } catch {
    throw new Error('Not saved: give the picture\'s full https address.')
  }
  if (url.protocol !== 'https:') throw new Error('Not saved: only https addresses are read.')
  const response = await safeFetch(url.toString(), {
    headers: { accept: 'image/png,image/jpeg,image/gif,image/webp' },
    signal: context.signal ? AbortSignal.any([context.signal, AbortSignal.timeout(PICTURE_TIMEOUT_MS)])
      : AbortSignal.timeout(PICTURE_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Not saved: the address answered HTTP ${response.status}.`)
  const bytes = await readBounded(response.body as ReadableStream<Uint8Array> | null)
  const mime = sniffPictureMime(bytes)
  if (!mime) throw new Error('Not saved: that address is not a PNG, JPEG, GIF or WebP picture.')

  const ownerId = resolveEffectiveUserId(context)
  const { attachment } = await fileServiceFor(context.prisma).store({
    attribution: attributionFromActorContext(context.actorContext),
    body: Readable.from(bytes),
    filename: fileName(args.name, url, mime),
    mime,
    organizationId: context.channel.organizationId,
    uploaderId: ownerId,
  })
  // Where the bytes came from: a run that reads this file records no disclosure source
  // (attachment-read-access.ts). Without the row it is read as the person's own file, which only restricts more.
  await context.prisma.webPicture.create({ data: { attachmentId: attachment.id,
    organizationId: context.channel.organizationId, sourceUrl: url.toString() } })
  return {
    inputSummary: url.host,
    outputPreview: ownerId
      ? `Saved ${attachment.filename} (${attachment.mime}, ${attachment.sizeBytes} bytes) from ${url.host}: `
        + `attachment id=${attachment.id}. Use it as a block's pictureId in email_subscribers_send, `
        + 'or with send_message attachmentIds. Say where it came from wherever you show it.'
      : `Saved ${attachment.filename} as attachment id=${attachment.id}, but this run acts for nobody, `
        + 'so the file has no owner and cannot go in an email or a message.',
    toolName: 'web_picture_save',
  }
}
