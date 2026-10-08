import {
  assertUploadScreenshot, sourceUploadAsset, SourceRejectedError,
  type ConnectionContext, type SourceAssetUploadInput, type UploadAssetInput,
} from '@nessie/board-sources'

import type { LinearGraphQl } from './lanes.js'
import { LINEAR_ASSET_HOSTS } from './normalise.js'

// Exact Linear storage endpoints only. A provider response cannot nominate an
// arbitrary storage bucket or widen this to every Amazon/Linear subdomain.
// The documented private storage host. Additional signed-upload hosts require
// hostname-only evidence from this source's live fileUpload response.
export const LINEAR_UPLOAD_HOSTS = LINEAR_ASSET_HOSTS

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
  if (ctx.provider !== 'linear') throw refused()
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
      || url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.search
      || !(LINEAR_ASSET_HOSTS as readonly string[]).includes(url.hostname) || url.pathname === '/') throw refused()
    if (!(LINEAR_UPLOAD_HOSTS as readonly string[]).includes(target.hostname)) {
      throw new SourceRejectedError('LINEAR_UPLOAD_HOST_UNSUPPORTED',
        `Linear returned an unsupported upload host: ${target.hostname}.`)
    }
  } catch (error) {
    if (error instanceof SourceRejectedError && error.code === 'LINEAR_UPLOAD_HOST_UNSUPPORTED') throw error
    throw refused()
  }
  const headers: Record<string, string> = {}
  try {
    if (!Array.isArray(upload.headers) || upload.headers.length > 32) throw refused()
    const seen = new Set<string>()
    for (const header of upload.headers) {
      if (typeof header.key !== 'string' || typeof header.value !== 'string'
        || !/^[a-z0-9-]+$/i.test(header.key) || /[\r\n]/.test(header.value)
        || header.value.length > 4096) throw refused()
      const key = header.key.toLowerCase()
      if (seen.has(key) || !(key.startsWith('x-amz-') || key.startsWith('x-goog-')
        || ['content-type', 'cache-control', 'content-disposition'].includes(key))) throw refused()
      seen.add(key)
      headers[header.key] = header.value
    }
    if (!seen.has('content-type')) headers['Content-Type'] = frozen.mime
    if (!seen.has('cache-control')) headers['Cache-Control'] = 'private, max-age=31536000'
    if (new Headers(headers).get('content-type') !== frozen.mime) throw refused()
    const acl = new Headers(headers).get('x-amz-acl')
    if (acl && !['private', 'bucket-owner-full-control'].includes(acl)) throw refused()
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
