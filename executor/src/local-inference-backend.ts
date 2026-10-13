import type { ExecutorInferenceSource, LocalInferenceAttemptRequest } from '@nessie/schemas'
import type { OllamaChatEvent } from './ollama-chat.js'

/** Provider-independent observation consumed by the one signed host loop. */
export type ObservedInferenceModel = {
  inferenceSource?: ExecutorInferenceSource
  capabilities: string[]
  identitySource?: 'owner_configuration'
  manifestDigest: string
  name: string
  numCtxCap: number | null
  maxOutputTokens?: number
  modelRevision?: string
  remoteHost: string | null
  remoteModel: string | null
  sizeBytes: number | null
}

export type LocalInferenceStreamInput = {
  attempt: LocalInferenceAttemptRequest
  origin: string
  signal: AbortSignal
  think: boolean
}

export type LocalInferenceBackend = {
  observe: () => Promise<ObservedInferenceModel[]>
  stream: (input: LocalInferenceStreamInput) => AsyncGenerator<OllamaChatEvent>
}
