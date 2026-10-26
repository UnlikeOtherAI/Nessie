import { open, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import type { File } from 'unzipper'
import { parseSpreadsheetXml, isSpreadsheetNamespace, spreadsheetXmlRoot } from './spreadsheet-xml.js'

/** The dictionary and its fixed-width index stay on disk, regardless of the number of unique strings. */
export class SpreadsheetStrings {
  private count = 0
  private position = 0
  private readonly cache = new Map<number, string>()
  private constructor(private readonly values: FileHandle, private readonly offsets: FileHandle) {}

  static async create(directory: string, source?: File): Promise<SpreadsheetStrings> {
    const values = await open(join(directory, 'strings'), 'wx+', 0o600)
    let offsets: FileHandle | undefined
    try {
      offsets = await open(join(directory, 'offsets'), 'wx+', 0o600)
      const store = new SpreadsheetStrings(values, offsets)
      if (source) await store.prepare(source)
      return store
    } catch (error) { await values.close(); await offsets?.close(); throw error }
  }

  private async prepare(source: File): Promise<void> {
    let current: string | null = null
    let reading = false
    let phonetic = false
    let pending: string[] = []
    const root = spreadsheetXmlRoot('sst')
    await parseSpreadsheetXml(source, parser => {
      parser.on('opentag', tag => {
        root(tag)
        if (!isSpreadsheetNamespace(tag.uri)) return
        if (tag.local === 'si') current = ''
        if (tag.local === 'rPh') phonetic = true
        if (tag.local === 't' && current !== null && !phonetic) reading = true
      })
      const acceptText = (text: string): void => {
        if (!reading || current === null) return
        current += text
        if (current.length > 128 * 1024) throw new Error('Spreadsheet string exceeds the processing limit.')
      }
      parser.on('text', acceptText)
      parser.on('cdata', acceptText)
      parser.on('closetag', tag => {
        if (!isSpreadsheetNamespace(tag.uri)) return
        if (tag.local === 't') reading = false
        if (tag.local === 'rPh') phonetic = false
        if (tag.local === 'si') { pending.push(current ?? ''); current = null }
      })
    }, async () => {
      const batch = pending
      pending = []
      const records: Buffer[] = []
      const indexes: Buffer[] = []
      for (const text of batch) {
        const bytes = Buffer.from(text)
        const index = Buffer.alloc(12)
        index.writeBigUInt64LE(BigInt(this.position))
        index.writeUInt32LE(bytes.length, 8)
        indexes.push(index)
        records.push(bytes)
        this.position += bytes.length
        this.count++
      }
      if (batch.length) {
        await this.values.writeFile(Buffer.concat(records))
        await this.offsets.writeFile(Buffer.concat(indexes))
      }
    })
  }

  async get(index: number): Promise<string> {
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.count) throw new Error('Invalid spreadsheet string index.')
    const cached = this.cache.get(index)
    if (cached !== undefined) { this.cache.delete(index); this.cache.set(index, cached); return cached }
    const entry = Buffer.alloc(12)
    if ((await this.offsets.read(entry, 0, 12, index * 12)).bytesRead !== 12) throw new Error('Incomplete spreadsheet string index.')
    const bytes = Buffer.alloc(entry.readUInt32LE(8))
    if ((await this.values.read(bytes, 0, bytes.length, Number(entry.readBigUInt64LE()))).bytesRead !== bytes.length) {
      throw new Error('Incomplete spreadsheet string data.')
    }
    const value = bytes.toString('utf8')
    // Each value is also bounded: the cache never retains the entire shared-string table.
    if (value.length <= 4096) {
      if (this.cache.size >= 2048) this.cache.delete(this.cache.keys().next().value!)
      this.cache.set(index, value)
    }
    return value
  }

  async close(): Promise<void> { await this.values.close(); await this.offsets.close() }
}
