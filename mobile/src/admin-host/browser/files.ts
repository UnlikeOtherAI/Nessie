import { fromByteArray } from 'base64-js'
import { HostEvent, HostEventTarget } from './events'
import { unavailable } from './unavailable'

type BlobPart = string | ArrayBuffer | ArrayBufferView | HostBlob

const bytesOf = (part: BlobPart): Uint8Array => {
  if (typeof part === 'string') return new TextEncoder().encode(part)
  if (part instanceof HostBlob) return part.content
  if (ArrayBuffer.isView(part)) return new Uint8Array(part.buffer, part.byteOffset, part.byteLength)
  return new Uint8Array(part)
}

const join = (parts: readonly Uint8Array[]): Uint8Array => {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0))
  let offset = 0
  for (const part of parts) {
    joined.set(part, offset)
    offset += part.byteLength
  }
  return joined
}

/**
 * React Native's own Blob lives in native memory and cannot be made from bytes. Admin builds files
 * from bytes and reads them back, so these keep the bytes in JavaScript. The largest is a 5 MB picture.
 */
export class HostBlob {
  readonly content: Uint8Array
  readonly size: number
  readonly type: string

  constructor(parts: readonly BlobPart[] = [], options: { type?: string } = {}) {
    // Always a copy: a caller may reuse the buffer it passed.
    this.content = join(parts.map(bytesOf))
    this.size = this.content.byteLength
    this.type = (options.type ?? '').toLowerCase()
  }

  slice(start = 0, end = this.size, type = ''): HostBlob {
    return new HostBlob([this.content.subarray(start, end)], { type })
  }

  arrayBuffer(): Promise<ArrayBuffer> {
    const copy = new ArrayBuffer(this.size)
    new Uint8Array(copy).set(this.content)
    return Promise.resolve(copy)
  }

  text(): Promise<string> {
    return Promise.resolve(new TextDecoder().decode(this.content))
  }

  stream(): never {
    return unavailable('Blob.stream')
  }
}

export class HostFile extends HostBlob {
  readonly lastModified: number
  readonly name: string

  constructor(parts: readonly BlobPart[], name: string, options: { type?: string; lastModified?: number } = {}) {
    super(parts, options)
    this.name = name
    this.lastModified = options.lastModified ?? Date.now()
  }
}

type ReaderHandler = ((event: HostEvent) => void) | null

export class HostFileReader extends HostEventTarget {
  result: string | ArrayBuffer | null = null
  error: Error | null = null
  readyState: 0 | 1 | 2 = 0
  onload: ReaderHandler = null
  onloadend: ReaderHandler = null
  onerror: ReaderHandler = null
  onabort: ReaderHandler = null
  private reading = 0

  readAsDataURL(blob: HostBlob): void {
    this.read(async () => `data:${blob.type || 'application/octet-stream'};base64,${fromByteArray(blob.content)}`)
  }

  readAsText(blob: HostBlob): void {
    this.read(() => blob.text())
  }

  readAsArrayBuffer(blob: HostBlob): void {
    this.read(() => blob.arrayBuffer())
  }

  abort(): void {
    if (this.readyState !== 1) return
    this.reading++
    this.readyState = 2
    this.result = null
    this.emit('abort', this.onabort)
    this.emit('loadend', this.onloadend)
  }

  private read(load: () => Promise<string | ArrayBuffer>): void {
    const reading = ++this.reading
    this.readyState = 1
    this.result = null
    this.error = null
    const finish = (type: 'load' | 'error') => {
      if (reading !== this.reading) return
      this.readyState = 2
      this.emit(type, type === 'load' ? this.onload : this.onerror)
      this.emit('loadend', this.onloadend)
    }
    load().then(result => {
      if (reading === this.reading) this.result = result
      finish('load')
    }, (error: unknown) => {
      if (reading === this.reading) this.error = error instanceof Error ? error : new Error(String(error))
      finish('error')
    })
  }

  private emit(type: string, handler: ReaderHandler): void {
    const event = new HostEvent(type)
    this.dispatchEvent(event)
    handler?.call(this, event)
  }
}

type FormValue = string | HostFile

export class HostFormData {
  private fields: Array<[string, FormValue]> = []

  append(name: string, value: string | HostBlob, filename?: string): void {
    this.fields.push([name, value instanceof HostBlob ? this.named(value, filename) : String(value)])
  }

  set(name: string, value: string | HostBlob, filename?: string): void {
    this.delete(name)
    this.append(name, value, filename)
  }

  delete(name: string): void {
    this.fields = this.fields.filter(([field]) => field !== name)
  }

  get(name: string): FormValue | null {
    return this.fields.find(([field]) => field === name)?.[1] ?? null
  }

  getAll(name: string): FormValue[] {
    return this.fields.filter(([field]) => field === name).map(([, value]) => value)
  }

  has(name: string): boolean {
    return this.fields.some(([field]) => field === name)
  }

  entries(): IterableIterator<[string, FormValue]> {
    return this.fields.values()
  }

  [Symbol.iterator](): IterableIterator<[string, FormValue]> {
    return this.entries()
  }

  private named(value: HostBlob, filename: string | undefined): HostFile {
    if (value instanceof HostFile && (filename === undefined || filename === value.name)) return value
    return new HostFile([value], filename ?? 'blob', { type: value.type })
  }
}

/** `multipart/form-data` (RFC 7578), with the name escaping a browser uses. */
export const encodeForm = (form: HostFormData): { bytes: Uint8Array; contentType: string } => {
  const boundary = `----NessieAdmin${crypto.randomUUID().replaceAll('-', '')}`
  const escape = (name: string) => name.replace(/\r\n|\r|\n/g, '%0D%0A').replaceAll('"', '%22')
  const encoder = new TextEncoder()
  const parts: Uint8Array[] = []
  for (const [name, value] of form) {
    const file = typeof value === 'string' ? '' : `; filename="${escape(value.name)}"`
    const type = typeof value === 'string' ? '' : `\r\nContent-Type: ${value.type || 'application/octet-stream'}`
    parts.push(encoder.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="${escape(name)}"${file}${type}\r\n\r\n`,
    ))
    parts.push(typeof value === 'string' ? encoder.encode(value) : value.content, encoder.encode('\r\n'))
  }
  parts.push(encoder.encode(`--${boundary}--\r\n`))
  return { bytes: join(parts), contentType: `multipart/form-data; boundary=${boundary}` }
}

/** Object URLs name bytes held here. They mean something only to the hosted code, never to a native view. */
const objects = new Map<string, HostBlob>()
let objectSequence = 0

// The DOM types tie the static methods to the DOM's own Blob.
const BaseUrl: new (url: string | URL, base?: string | URL) => URL = URL

export class HostURL extends BaseUrl {
  static createObjectURL(blob: HostBlob): string {
    const url = `blob:nessie-admin/${++objectSequence}`
    objects.set(url, blob)
    return url
  }

  static revokeObjectURL(url: string): void {
    objects.delete(url)
  }
}

export const forgetObjectUrls = (): void => objects.clear()
export const objectAt = (url: string): HostBlob | undefined => objects.get(url)
