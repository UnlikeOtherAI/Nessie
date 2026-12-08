import { requireOptionalNativeModule } from 'expo-modules-core'
import { chatMedia } from '../ConversationDraft'
import { number, record, string as text } from '../conversation-model'
import type { ChatSession } from '../session'
import { fallbackUuidV4, type UploadedComposeFile } from './mailTypes'

type MailAttachmentSource = {
  url?: string
  localUri?: string
  filename?: string
  mimeType?: string
  headers: Record<string, string>
}

type MailAttachmentViewerOptions = {
  localUri: string
  mimeType?: string
  title?: string
}

type MailAttachmentPickerOptions = {
  allowMultiple: boolean
  mimeTypes: string[]
}

export type CachedMailAttachment = {
  localUri: string
  filename: string
  mimeType: string
  sizeBytes: number
}

export type PickedDeviceAttachment = {
  uri: string
  name: string
  mimeType: string
  sizeBytes: number
}

type NessieMailAttachmentModule = {
  downloadAttachment(options: MailAttachmentSource): Promise<CachedMailAttachment>
  openAttachmentWithSystemViewer(options: MailAttachmentViewerOptions): Promise<boolean>
  saveAttachmentToDevice(options: MailAttachmentSource): Promise<boolean>
  pickAttachments(options: MailAttachmentPickerOptions): Promise<PickedDeviceAttachment[]>
}

const nativeAttachment = requireOptionalNativeModule<NessieMailAttachmentModule>('NessieMailAttachment')

export const hasNativeMailAttachment = Boolean(nativeAttachment)

export function newMailIdempotencyKey(): string {
  return chatMedia?.newId() || globalThis.crypto?.randomUUID?.() || fallbackUuidV4()
}

export function hapticSelection(): void {
  void import('expo-haptics')
    .then(haptics => haptics.selectionAsync())
    .catch(() => undefined)
}

export function hapticLight(): void {
  void import('expo-haptics')
    .then(haptics => haptics.impactAsync(haptics.ImpactFeedbackStyle.Light))
    .catch(() => undefined)
}

function handleNativeError(api: ChatSession, error: unknown): never {
  if (error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'HTTP_401') {
    api.notifyUnauthorized()
  }
  throw error
}

export async function downloadAndCacheMailAttachment(
  api: ChatSession,
  downloadPath: string,
  filename: string,
  mimeType?: string,
): Promise<CachedMailAttachment> {
  if (!nativeAttachment) {
    const localUri = await api.download(downloadPath, filename, mimeType, 'preview')
    return { localUri, filename, mimeType: mimeType || 'application/octet-stream', sizeBytes: 0 }
  }
  try {
    const req = api.mailAttachmentRequest(downloadPath)
    return await nativeAttachment.downloadAttachment({
      url: req.url,
      headers: req.headers,
      filename,
      ...(mimeType ? { mimeType } : {}),
    })
  } catch (error) {
    handleNativeError(api, error)
  }
}

export async function previewMailAttachment(
  api: ChatSession,
  downloadPath: string,
  filename: string,
  mimeType?: string,
  cachedLocalUri?: string,
): Promise<CachedMailAttachment> {
  if (!nativeAttachment) {
    const localUri = cachedLocalUri || await api.download(downloadPath, filename, mimeType, 'open')
    return { localUri, filename, mimeType: mimeType || 'application/octet-stream', sizeBytes: 0 }
  }
  try {
    const cached = cachedLocalUri
      ? { localUri: cachedLocalUri, filename, mimeType: mimeType || 'application/octet-stream', sizeBytes: 0 }
      : await downloadAndCacheMailAttachment(api, downloadPath, filename, mimeType)
    await nativeAttachment.openAttachmentWithSystemViewer({
      localUri: cached.localUri,
      mimeType: cached.mimeType,
      title: filename,
    })
    return cached
  } catch (error) {
    handleNativeError(api, error)
  }
}

export async function saveMailAttachmentToDevice(
  api: ChatSession,
  downloadPath: string,
  filename: string,
  mimeType?: string,
  cachedLocalUri?: string,
): Promise<boolean> {
  if (!nativeAttachment) {
    await api.download(downloadPath, filename, mimeType, 'open')
    return true
  }
  try {
    const req = api.mailAttachmentRequest(downloadPath)
    return await nativeAttachment.saveAttachmentToDevice({
      url: req.url,
      ...(cachedLocalUri ? { localUri: cachedLocalUri } : {}),
      headers: req.headers,
      filename,
      ...(mimeType ? { mimeType } : {}),
    })
  } catch (error) {
    handleNativeError(api, error)
  }
}

export async function shareMailAttachment(
  api: ChatSession,
  downloadPath: string,
  filename: string,
  mimeType?: string,
  cachedLocalUri?: string,
): Promise<CachedMailAttachment> {
  const cached = cachedLocalUri
    ? { localUri: cachedLocalUri, filename, mimeType: mimeType || 'application/octet-stream', sizeBytes: 0 }
    : await downloadAndCacheMailAttachment(api, downloadPath, filename, mimeType)
  const { shareAsync } = await import('expo-sharing')
  await shareAsync(cached.localUri, { mimeType: cached.mimeType, dialogTitle: filename })
  return cached
}

export async function pickAndUploadComposeFiles(
  api: ChatSession,
  allowMultiple = true,
): Promise<UploadedComposeFile[]> {
  let selections: Array<{ uri: string; name: string; mimeType: string; sizeBytes?: number }> = []
  if (nativeAttachment) {
    const picked = await nativeAttachment.pickAttachments({ allowMultiple, mimeTypes: ['*/*'] })
    selections = picked.map(item => ({
      uri: item.uri,
      name: item.name,
      mimeType: item.mimeType || 'application/octet-stream',
      sizeBytes: item.sizeBytes,
    }))
  } else if (chatMedia) {
    const single = await chatMedia.pick(false)
    if (single) selections = [single]
  }
  if (!selections.length) return []
  const uploaded: UploadedComposeFile[] = []
  for (const item of selections) {
    const res = record(await api.upload({
      uri: item.uri,
      name: item.name,
      mimeType: item.mimeType || 'application/octet-stream',
    }))
    const id = text(res.id)
    if (id) {
      uploaded.push({
        id,
        filename: text(res.filename) || item.name,
        mimeType: text(res.mime) || item.mimeType,
        sizeBytes: typeof res.sizeBytes === 'number' ? number(res.sizeBytes) : item.sizeBytes,
      })
    }
  }
  return uploaded
}
