import type { ModelConfig } from '@nessie/config'
import { createInferenceService, inferenceTransport, isLedgerEndpoint,
  resolveRuntimeProvider, type ModelProviderConfig } from '@nessie/runtime'
import { z } from 'zod'

const MAX_CATALOG_BYTES = 1024 * 1024
const catalog = z.object({ data: z.array(z.object({
  id: z.string(),
  architecture: z.object({ input_modalities: z.array(z.string()).max(16).optional() }).optional(),
})).max(2_000) })

/** Keep admission and classification on the same resolved team connector. */
export const receiptModelConfig = (
  config: ModelConfig, selection: { provider: string; model: string },
): ModelProviderConfig => ({
  ...config,
  provider: resolveRuntimeProvider(selection.provider)
    ?? (isLedgerEndpoint(config.baseUrl) ? 'openai-compatible' : config.provider),
  modelName: selection.model,
  serviceId: selection.provider,
})

/** A private deployment may implement the chat protocol without accepting pictures. */
async function declaredImageSupport(config: ModelProviderConfig, base: URL, model: string): Promise<boolean> {
  base.pathname = base.pathname.replace(/\/+$/, '') + '/models'
  try {
    const response = await inferenceTransport.fetch(base.toString(), {
      headers: { Accept: 'application/json', ...(config.apiKey ? { Authorization: 'Bearer ' + config.apiKey } : {}) },
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(4_000),
    })
    if (!response.body) return false
    const reader = response.body.getReader()
    try {
      if (!response.ok) return false
      const chunks: Uint8Array[] = []
      let length = 0
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        length += value.byteLength
        if (length > MAX_CATALOG_BYTES) return false
        chunks.push(value)
      }
      const parsed = catalog.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      if (!parsed.success) return false
      const matching = parsed.data.data.filter(row => row.id === model)
      return matching.length === 1 && matching[0]?.architecture?.input_modalities?.includes('image') === true
    } finally { await reader.cancel().catch(() => undefined) }
  } catch { return false }
}

export async function receiptModelReadsImages(config: ModelProviderConfig, model: string): Promise<boolean> {
  const service = createInferenceService(config)
  try {
    if (!(await service.getCapabilities(model)).effectiveSnapshot.supportsVision) return false
    const base = config.baseUrl ? new URL(config.baseUrl) : null
    if (!base || base.origin === 'https://api.openai.com' || isLedgerEndpoint(config.baseUrl)) return true
    // The host is the same deployment-configured origin as classification. The catalog receives only a GET.
    return declaredImageSupport(config, base, model)
  } finally { service.close() }
}
