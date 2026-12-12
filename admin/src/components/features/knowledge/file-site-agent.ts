import { validateSiteAgentCapabilityInput, type SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'

export const DOCUMENT_AGENT_FILE_MAX_BYTES = 10 * 1024 * 1024
const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object', additionalProperties: false, properties, required,
})
const observation = { type: 'string', minLength: 1, maxLength: 80 }
const offset = { type: 'integer', minimum: 0, maximum: DOCUMENT_AGENT_FILE_MAX_BYTES }
const schemas = {
  read: object({ observation, offset, encoding: { enum: ['utf8', 'base64'] } }),
  stage: object({ observation, offset, totalBytes: offset, encoding: { enum: ['utf8', 'base64'] },
    data: { type: 'string', maxLength: 8000 } }, ['observation', 'offset', 'totalBytes', 'encoding', 'data']),
  save: object({ observation, upload: observation }, ['observation', 'upload']),
}

export type FileAgentOwner = {
  available: () => boolean
  canWrite: () => boolean
  editing?: () => boolean
  version: () => string | undefined
  read: (signal: AbortSignal) => Promise<{ bytes: Uint8Array; filename: string; mime: string }>
  save: (file: File, baseVersionId: string) => Promise<{ id: string } | { conflict: true }>
}
class FileRefusal extends Error {}
const refuse = (reason: string): never => { throw new FileRefusal(reason) }
const encode = (bytes: Uint8Array) => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
const decode = (data: string): Uint8Array => {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) {
    return refuse('invalid_file_base64')
  }
  const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0))
  if (encode(bytes) !== data) return refuse('invalid_file_base64')
  return bytes
}

/** The open file's source download and version upload, with browser-local chunk assembly. */
export const createFileSiteAgentCapabilities = (owner: FileAgentOwner): SiteAgentCapabilityDefinition[] => {
  let lease: { id: string; version: string; source: Awaited<ReturnType<FileAgentOwner['read']>> } | null = null
  let upload: { id: string; bytes: Uint8Array; offset: number } | null = null
  const current = (signal: AbortSignal) => {
    if (signal.aborted) return refuse('cancelled')
    if (!owner.available() || !owner.version()) return refuse('document_unavailable')
    if (owner.editing?.()) return refuse('document_edit_in_progress')
  }
  const admitted = (input: Record<string, unknown>, signal: AbortSignal) => {
    current(signal)
    if (!lease || input.observation !== lease.id || lease.version !== owner.version()) {
      upload = null
      return refuse('stale_document_observation')
    }
    return lease
  }
  const definition = (name: keyof typeof schemas, description: string, write: boolean,
    run: (input: Record<string, unknown>, signal: AbortSignal) => Promise<unknown> | unknown,
  ): SiteAgentCapabilityDefinition => ({
    name: `document_file_${name}`, description, inputSchema: schemas[name],
    annotations: { readOnlyHint: !write, untrustedContentHint: true, consequentialHint: write },
    execute: async (input, { signal }) => {
      try {
        current(signal)
        if (!validateSiteAgentCapabilityInput(schemas[name], input)) return refuse('invalid_arguments')
        if (write && !owner.canWrite()) { upload = null; return refuse('document_read_only') }
        return await run(input, signal)
      } catch (error) {
        if (error instanceof FileRefusal) return { status: 'refused', reason: error.message }
        throw error
      }
    },
  })
  return [
    definition('read', 'Read the open file’s original source in bounded chunks. All uploaded formats are supported. '
      + 'Use utf8 for text/HTML/Markdown and base64 for binary files such as PDF, Office documents and images. '
      + 'Offsets use characters for utf8, bytes for base64. Preserve the format; never save extracted text over a binary. '
      + 'Returns an observation for staging and saving an edited version.', false, async (input, signal) => {
      if (Number(input.offset ?? 0) > 0 && input.observation === undefined) return refuse('document_observation_required')
      if (input.observation !== undefined) admitted(input, signal)
      const version = owner.version()!
      if (!lease || lease.version !== version) {
        const source = await owner.read(signal)
        current(signal)
        if (owner.version() !== version) return refuse('stale_document_observation')
        if (source.bytes.length > DOCUMENT_AGENT_FILE_MAX_BYTES) return refuse('document_source_too_large')
        lease = { id: crypto.randomUUID(), version, source }
        upload = null
      }
      const start = Number(input.offset ?? 0)
      let text: string | null = null
      if (input.encoding === 'utf8') {
        try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(lease.source.bytes) }
        catch { return refuse('document_source_not_utf8') }
      }
      const length = text?.length ?? lease.source.bytes.length
      let end = Math.min(start + 4000, length)
      const high = (code: number) => code >= 0xD800 && code <= 0xDBFF
      const low = (code: number) => code >= 0xDC00 && code <= 0xDFFF
      if (text !== null && low(text.charCodeAt(start)) && high(text.charCodeAt(start - 1))) {
        return refuse('invalid_document_text_offset')
      }
      if (text !== null && high(text.charCodeAt(end - 1)) && low(text.charCodeAt(end))) end--
      return { observation: lease.id, versionId: version, filename: lease.source.filename, mime: lease.source.mime,
        sizeBytes: lease.source.bytes.length, encoding: text === null ? 'base64' : 'utf8',
        data: text === null ? encode(lease.source.bytes.subarray(start, end)) : text.slice(start, end),
        nextOffset: end < length ? end : null }
    }),
    definition('stage', 'Stage an edited file in this browser without saving yet. Send contiguous chunks, starting '
      + 'at byte offset 0, with the complete totalBytes (up to 10 MiB). utf8 data is encoded as UTF-8; binary data uses '
      + 'base64. Use returned nextOffset for the next chunk and upload for document_file_save. Starting at 0 replaces '
      + 'an unfinished upload. Staging never changes the document.', true, (input, signal) => {
      admitted(input, signal)
      const bytes = input.encoding === 'utf8' ? new TextEncoder().encode(input.data as string) : decode(input.data as string)
      if (input.encoding === 'utf8' && new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) !== input.data) {
        return refuse('invalid_file_text')
      }
      const total = Number(input.totalBytes)
      const start = Number(input.offset)
      if (start + bytes.length > total) return refuse('invalid_file_chunk')
      if (start === 0) upload = { id: crypto.randomUUID(), bytes: new Uint8Array(total), offset: 0 }
      if (!upload || upload.offset !== start || upload.bytes.length !== total) return refuse('file_chunk_out_of_order')
      upload.bytes.set(bytes, start)
      upload.offset += bytes.length
      return { status: 'staged', upload: upload.id, nextOffset: upload.offset,
        complete: upload.offset === total, persisted: false }
    }),
    definition('save', 'Save a completely staged file as a new version of the open document, retaining its original '
      + 'filename and type. Requires the current observation and upload returned by document_file_stage. '
      + 'The ordinary version upload rechecks access and refuses a newer source version.', true, async (input, signal) => {
      const observed = admitted(input, signal)
      if (!upload || input.upload !== upload.id || upload.offset !== upload.bytes.length) {
        return refuse('file_upload_incomplete')
      }
      const bytes = upload.bytes
      upload = null
      lease = null
      const file = new File([bytes.slice().buffer], observed.source.filename, { type: observed.source.mime })
      const saved = await owner.save(file, observed.version)
      if ('conflict' in saved) return refuse('document_version_conflict')
      return { status: 'saved', versionId: saved.id, persisted: true }
    }),
  ]
}
