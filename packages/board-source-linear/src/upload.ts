import {
  assertUploadScreenshot, sourceUploadAsset, SourceRejectedError,
  type ConnectionContext, type SourceAssetUploadInput, type UploadAssetInput,
} from '@nessie/board-sources'

import type { LinearGraphQl } from './lanes.js'
import { LINEAR_ASSET_HOSTS } from './normalise.js'

// Exact Linear storage endpoints only. A provider response cannot nominate an
// arbitrary storage bucket or widen this to every Amazon/Linear subdomain.
export const LINEAR_UPLOAD_HOSTS = [
  ...LINEAR_ASSET_HOSTS,
  'linear-production-file-storage.s3.us-west-2.amazonaws.com',
  'linear-production-file-storage.s3.amazonaws.com',
] as const

export const FILE_UPLOAD_MUTATION = `
  mutation FileUpload($contentType: String!, $filename: String!, $size: Int!) {
    fileUpload(contentType: $contentType, filename: $filename, size: $size, makePublic: false) {
      success
      uploadFile { uploadUrl assetUrl headers { key value } }
    }
  }
`

type UploadPayload = {
  fileUpload?: { success: boolean; uploadFile: {
    uploadUrl: string; assetUrl: string; headers: { key: string; value: string }[]
  } | null }
}

const refused = () => new SourceRejectedError('LINEAR_UPLOAD_REFUSED', 'Linear could not accept this screenshot.')

/** Upload only bytes, under the selected source credential; never ask Linear to fetch a private URL. */
export const uploadLinearAsset = async (
  gql: LinearGraphQl,
  ctx: ConnectionContext,
  asset: UploadAssetInput,
  put: (input: SourceAssetUploadInput) => Promise<void> = sourceUploadAsset,
): Promise<{ assetUrl: string }> => {
  assertUploadScreenshot(asset)
  // Freeze before requesting the signed target, not just before its PUT.
  const frozen = { ...asset, bytes: Uint8Array.from(asset.bytes) }
  await asset.beforeEffect?.()
  let upload: NonNullable<NonNullable<UploadPayload['fileUpload']>['uploadFile']>
  try {
    const result = await gql<UploadPayload>(ctx.credential.accessToken, FILE_UPLOAD_MUTATION, {
      contentType: frozen.mime, filename: frozen.filename, size: frozen.bytes.byteLength,
    })
    if (!result.fileUpload?.success || !result.fileUpload.uploadFile) throw refused()
    upload = result.fileUpload.uploadFile
    const target = new URL(upload.uploadUrl)
    const url = new URL(upload.assetUrl)
    if (target.protocol !== 'https:' || target.username || target.password || target.hash
      || (target.port && target.port !== '443')
      || !(LINEAR_UPLOAD_HOSTS as readonly string[]).includes(target.hostname)
      || url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.search
      || !(LINEAR_ASSET_HOSTS as readonly string[]).includes(url.hostname) || url.pathname === '/') throw refused()
  } catch {
    throw refused()
  }
  const headers: Record<string, string> = { 'content-type': frozen.mime, 'cache-control': 'private, max-age=31536000' }
  try {
    if (!Array.isArray(upload.headers) || upload.headers.length > 32) throw refused()
    const seen = new Set<string>()
    for (const header of upload.headers) {
      if (typeof header.key !== 'string' || typeof header.value !== 'string'
        || !/^[a-z0-9-]+$/i.test(header.key) || /[\r\n]/.test(header.value)
        || header.value.length > 4096) throw refused()
      const key = header.key.toLowerCase()
      if (seen.has(key) || !(key.startsWith('x-amz-')
        || ['content-type', 'cache-control', 'content-disposition'].includes(key))) throw refused()
      seen.add(key)
      headers[key] = header.value
    }
    if (headers['content-type'] !== frozen.mime) throw refused()
  } catch {
    throw refused()
  }
  await asset.beforeEffect?.()
  try {
    await put({ url: upload.uploadUrl, allowedHosts: LINEAR_UPLOAD_HOSTS, headers, asset: frozen })
  } catch {
    throw refused()
  }
  return { assetUrl: upload.assetUrl }
}
