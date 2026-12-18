import type { LedgerAttribution, ModelClient } from '@nessie/runtime'

import { captureHealth } from './capture-health.js'

export const getEmbedding = async (
  text: string,
  client: ModelClient,
  usage?: LedgerAttribution,
): Promise<number[]> => client.embed(text, { usage })

/** The embedding a memory is stored with; null when it has none. Repeated failures are reported. */
export const embedForCapture = async (
  content: string,
  config: { lexicalOnly?: boolean; modelClient: ModelClient },
  usage: LedgerAttribution,
): Promise<number[] | null> => {
  if (config.lexicalOnly) return null
  const health = captureHealth(config.modelClient, 'embedding')
  try {
    return await getEmbedding(content, config.modelClient, usage)
  } catch (error) {
    health.failed(error)
    return null
  } finally {
    health.settled()
  }
}
