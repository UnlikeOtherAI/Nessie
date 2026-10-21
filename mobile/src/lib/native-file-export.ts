const MAX_BYTES = 64 * 1024 * 1024
const MAX_BASE64 = 256 * 1024

export type FileExportMessage = {
  type: 'nessie:file-export'
  id: string
  action: 'begin' | 'chunk' | 'finish' | 'cancel'
  step?: number
  filename?: string
  mimeType?: string
  size?: number
  base64?: string
}
export type FileExportResult = { id: string; step: number; outcome: 'ready' | 'finished' | 'failed' }
export type NativeExportFile = {
  append: (base64: string) => void
  deliver: (isCurrent: () => boolean) => Promise<void>
  remove: () => void
}

export const fileExportResultScript = (result: FileExportResult): string =>
  `window.dispatchEvent(new CustomEvent('nessie:native-file-export-result', { detail: ${JSON.stringify(result)} }));`

export const isFileExportMessage = (value: unknown): value is FileExportMessage => {
  if (!value || typeof value !== 'object') return false
  const msg = value as Partial<FileExportMessage>
  return msg.type === 'nessie:file-export' && typeof msg.id === 'string'
    && /^[\w-]{1,80}$/.test(msg.id)
    && ['begin', 'chunk', 'finish', 'cancel'].includes(msg.action ?? '')
}

export const isNativeFileExportSource = (source: string, adminUrl: string): boolean => {
  try { return new URL(source).origin === new URL(adminUrl).origin } catch { return false }
}

/** One short-lived byte transfer, with strict ordering and no credential/URL API. */
export const createNativeFileExporter = (
  createFile: (id: string, filename: string, mimeType: string) => Promise<NativeExportFile>,
  reply: (result: FileExportResult) => void,
): { receive: (message: FileExportMessage) => Promise<void>; retire: () => void } => {
  type Transfer = {
    id: string; size: number; written: number; step: number; file?: NativeExportFile; delivering: boolean
  }
  let active: Transfer | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined
  const retire = (): void => {
    const old = active
    active = undefined
    clearTimeout(expiry)
    // Once the share sheet is open, its completion owns cleanup.
    if (!old?.delivering) old?.file?.remove()
  }
  const touch = (): void => {
    clearTimeout(expiry)
    expiry = setTimeout(retire, 60_000)
  }
  const receive = async (msg: FileExportMessage): Promise<void> => {
    if (msg.action === 'cancel') {
      if (active?.id === msg.id) retire()
      return
    }
    const failed = (): void => reply({ id: msg.id, step: msg.step ?? -1, outcome: 'failed' })
    if (!Number.isSafeInteger(msg.step) || (msg.step ?? -1) < 0) { failed(); return }
    try {
      if (msg.action === 'begin') {
        if (active || msg.step !== 0 || !Number.isSafeInteger(msg.size) || (msg.size ?? -1) < 0
          || (msg.size ?? Infinity) > MAX_BYTES || typeof msg.filename !== 'string'
          || !msg.filename || msg.filename.length > 240 || /[\\/\x00-\x1f]/.test(msg.filename)
          || msg.filename === '.' || msg.filename === '..' || typeof msg.mimeType !== 'string'
          || !/^[\w.+-]+\/[\w.+-]+$/.test(msg.mimeType)) { failed(); return }
        const transfer: Transfer = { id: msg.id, size: msg.size!, written: 0, step: 0, delivering: false }
        active = transfer
        touch()
        const file = await createFile(msg.id, msg.filename, msg.mimeType)
        if (active !== transfer) { file.remove(); return }
        transfer.file = file
      } else {
        const transfer = active
        if (!transfer || transfer.id !== msg.id || msg.step !== transfer.step + 1
          || transfer.delivering || !transfer.file) { failed(); return }
        transfer.step = msg.step!
        if (msg.action === 'chunk') {
          const encoded = msg.base64
          if (typeof encoded !== 'string' || encoded.length === 0 || encoded.length > MAX_BASE64
            || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
            throw new Error('Invalid file chunk')
          }
          const length = encoded.length / 4 * 3 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0)
          if (transfer.written + length > transfer.size) throw new Error('Unexpected file size')
          transfer.file.append(encoded)
          transfer.written += length
          touch()
        } else {
          if (transfer.written !== transfer.size) throw new Error('Incomplete file')
          transfer.delivering = true
          clearTimeout(expiry)
          try { await transfer.file.deliver(() => active === transfer) } finally { transfer.file.remove() }
          if (active !== transfer) return
          active = undefined
          reply({ id: msg.id, step: msg.step!, outcome: 'finished' })
          return
        }
      }
      reply({ id: msg.id, step: msg.step!, outcome: 'ready' })
    } catch {
      if (active?.id === msg.id) retire()
      failed()
    }
  }
  return { receive, retire }
}
