import {
  assertUploadScreenshot, privateAssetUploadHeaders, sourceUploadAsset, SourceRejectedError,
  type ConnectionContext, type SourceAssetUploadInput, type UploadAssetInput,
} from '@nessie/board-sources'

import type { LinearGraphQl } from './lanes.js'
import { LINEAR_ASSET_HOSTS } from './normalise.js'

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
    if (target.protocol !== 'https:' || target.username || target.password || target.hash || target.hostname.length > 253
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
  let headers: Record<string, string>
  try {
    headers = privateAssetUploadHeaders(upload.headers, frozen.mime)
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
