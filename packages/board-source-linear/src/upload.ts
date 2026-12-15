import { withLinearAuthority } from './graphql.js'
import {
  assertUploadScreenshot, privateAssetUploadHeaders, privateAssetUploadUrl, sourceUploadAsset, SourceRejectedError,
  type ConnectionContext, type SourceAssetUploadInput, type UploadAssetInput,
} from '@nessie/board-sources'

import type { LinearGraphQl } from './lanes.js'
import { LINEAR_ASSET_HOSTS } from './normalise.js'

// Linear's private asset host plus the exact signed-upload host returned by
// this source's live fileUpload probe. No wildcard storage host is admitted.
export const LINEAR_UPLOAD_HOSTS = [...LINEAR_ASSET_HOSTS, 'storage.googleapis.com'] as const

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
  await ctx.assertCurrent?.()
  await asset.beforeEffect?.()
  let upload: NonNullable<NonNullable<UploadPayload['fileUpload']>['uploadFile']>
  try {
    const result = await withLinearAuthority(gql, ctx)<UploadPayload>(ctx.credential.accessToken,
      FILE_UPLOAD_MUTATION, {
      contentType: frozen.mime, filename: frozen.filename, size: frozen.bytes.byteLength,
    })
    if (!result.fileUpload?.success || !result.fileUpload.uploadFile) throw refused()
    upload = result.fileUpload.uploadFile
    privateAssetUploadUrl(upload.uploadUrl, LINEAR_UPLOAD_HOSTS)
    const url = new URL(upload.assetUrl)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.search
      || !(LINEAR_ASSET_HOSTS as readonly string[]).includes(url.hostname) || url.pathname === '/') throw refused()
  } catch (error) {
    if (error instanceof SourceRejectedError && error.code === 'ASSET_UPLOAD_HOST_UNSUPPORTED') {
      throw new SourceRejectedError('LINEAR_UPLOAD_HOST_UNSUPPORTED', error.detail)
    }
    throw refused()
  }
  let headers: Record<string, string>
  try {
    headers = privateAssetUploadHeaders(upload.headers, frozen.mime, frozen.bytes.byteLength)
  } catch {
    await ctx.assertCurrent?.()
    throw refused()
  }
  await ctx.assertCurrent?.()
  await asset.beforeEffect?.()
  try {
    await ctx.assertCurrent?.()
    await put({ url: upload.uploadUrl, allowedHosts: LINEAR_UPLOAD_HOSTS, headers, asset: frozen, signal: ctx.signal })
  } catch {
    throw refused()
  }
  await ctx.assertCurrent?.()
  return { assetUrl: upload.assetUrl }
}
