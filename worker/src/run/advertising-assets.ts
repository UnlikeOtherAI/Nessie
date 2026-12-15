type Fields = Record<string, unknown>
const fields = (value: unknown): value is Fields => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const uuid = (id: unknown): id is string => typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(id)

export function publicAdvertisingAsset(value: unknown, expectedId?: unknown): Fields | null {
  if (!fields(value) || !uuid(value.id) || expectedId !== undefined && value.id !== expectedId ||
    typeof value.name !== 'string' || /[/\\\p{Cc}]/u.test(value.name) ||
    typeof value.kind !== 'string' || typeof value.mimeType !== 'string' ||
    typeof value.sha256 !== 'string' || !/^[\da-f]{64}$/iu.test(value.sha256) ||
    typeof value.size !== 'number' || !Number.isSafeInteger(value.size) || value.size <= 0 ||
    typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))) return null
  const result: Fields = { id: value.id, name: value.name, kind: value.kind, mimeType: value.mimeType,
    sha256: value.sha256, size: value.size, createdAt: value.createdAt }
  for (const dimension of ['width', 'height']) {
    const n = value[dimension]
    if (n === null || typeof n === 'number' && Number.isSafeInteger(n) && n > 0) result[dimension] = n
  }
  return result
}

/** Only the signed-in person receives the fixed client page, through the original approval card. */
export function publicAdvertisingAssetResult(name: string, args: Fields, result: unknown): unknown {
  if (name === 'adgoes_asset_get') return publicAdvertisingAsset(result, args.assetId)
  if (name === 'adgoes_assets_list' && Array.isArray(result)) {
    const items = result.map(item => publicAdvertisingAsset(item))
    return items.every(Boolean) ? items : null
  }
  if (name === 'adgoes_asset_upload_begin' && uuid(args.projectId) && fields(result)) {
    const humanUrl = 'https://app.adgoes.live/assets?projectId=' + args.projectId
    if (Object.keys(result).length === 2 && result.kind === 'human_upload' && result.url === humanUrl) {
      return { pendingHumanUpload: true }
    }
  }
  return null
}

export const isAdvertisingAssetTool = (name: string) =>
  ['adgoes_asset_get', 'adgoes_assets_list', 'adgoes_asset_upload_begin'].includes(name)

/** Asset-backed creatives may expose only their immutable public metadata. */
export function publicAdvertisingCreative(value: unknown): Fields | null {
  if (!fields(value)) return null
  const copy = { ...value }
  if (copy.creativeAssetId != null || copy.creativeAsset != null) {
    if (!uuid(copy.creativeAssetId)) return null
    if (copy.creativeAsset != null) {
      const asset = publicAdvertisingAsset(copy.creativeAsset, copy.creativeAssetId)
      if (!asset) return null
      copy.creativeAsset = asset
    }
    delete copy.image_url
  }
  return copy
}

/** The provider's signed delivery endpoint is exclusively for server-to-server transfer. */
export const containsPrivateAssetTransfer = (output: string) =>
  /\/api\/v1\/creative-assets\/(?:delivery|[^/\s"]+\/upload)\b|\bBearer\s+[A-Za-z0-9._~-]+/iu.test(output)
