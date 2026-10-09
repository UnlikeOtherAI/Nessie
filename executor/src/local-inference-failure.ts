import { LocalInferenceApiError, localInferenceTransportCode } from './local-inference-api.js'
import { LocalInferenceFrameDeliveryError } from './local-inference-frame-delivery.js'
import { LocalInferenceReceiptError } from './local-inference-receipts.js'
import { OllamaChatError } from './ollama-chat.js'
import { LocalOpenAiError } from './openai-local-config.js'

const API_CODES = new Set([
  'LOCAL_INFERENCE_API_CANCELLED', 'LOCAL_INFERENCE_API_TIMEOUT', 'LOCAL_INFERENCE_API_UNREACHABLE',
  'LOCAL_INFERENCE_API_INVALID', 'LOCAL_INFERENCE_API_FAILED', 'LOCAL_ATTEMPT_FENCED', 'LOCAL_FRAME_OVERFLOW',
])

export type LocalInferenceFailure = {
  category: 'endpoint' | 'ollama' | 'relay' | 'receipt' | 'host'
  code: string
  apiCode?: string
  status?: number
  transportCode?: string
}

/** Closed diagnostic fields only: no provider text, private URLs, keys or exception messages. */
export const localInferenceFailure = (error: unknown): LocalInferenceFailure => {
  if (error instanceof LocalOpenAiError) return { category: 'endpoint', code: error.code }
  if (error instanceof OllamaChatError) return { category: 'ollama', code: error.code }
  const api = error instanceof LocalInferenceFrameDeliveryError ? error.failure : error
  const transportCode = api instanceof LocalInferenceApiError
    ? localInferenceTransportCode({ code: api.transportCode }) : undefined
  if (api instanceof LocalInferenceApiError) return {
    category: 'relay',
    code: api.code === 'LOCAL_INFERENCE_API_CANCELLED' ? 'cancelled' : 'local_inference_delivery_failed',
    ...(API_CODES.has(api.code) ? { apiCode: api.code } : {}),
    ...(api.status && Number.isInteger(api.status) && api.status >= 100 && api.status <= 599
      ? { status: api.status } : {}),
    ...(transportCode ? { transportCode } : {}),
  }
  if (error instanceof LocalInferenceReceiptError) return { category: 'receipt', code: 'local_inference_receipt_failed' }
  return { category: 'host', code: 'local_inference_host_failed' }
}
