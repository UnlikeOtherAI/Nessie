import { setTimeout as delay } from 'node:timers/promises'

import type { LocalInferenceSignedEnvelope } from '@nessie/schemas'

import { LocalInferenceApiError, type LocalInferenceDaemonApi, type LocalInferenceFrame } from './local-inference-api.js'

const MAX_TRANSMISSIONS = 3
const RETRY_DELAY_MS = 250

export class LocalInferenceFrameDeliveryError extends Error {
  override readonly name = 'LocalInferenceFrameDeliveryError'

  constructor(readonly failure: LocalInferenceApiError) {
    super('LOCAL_INFERENCE_FRAME_DELIVERY_FAILED')
  }
}

const ambiguous = (error: unknown): error is LocalInferenceApiError => (
  error instanceof LocalInferenceApiError
  && ['LOCAL_INFERENCE_API_TIMEOUT', 'LOCAL_INFERENCE_API_UNREACHABLE'].includes(error.code)
)

/** One ordered signed lane; replay changes the envelope, never the logical frame. */
export class LocalInferenceFrameDelivery {
  #pending: Promise<void> = Promise.resolve()

  constructor(private readonly dependencies: {
    api: Pick<LocalInferenceDaemonApi, 'submitFrame'>
    envelope: (frame: LocalInferenceFrame) => LocalInferenceSignedEnvelope
  }) {}

  submit(frame: LocalInferenceFrame, signal?: AbortSignal): Promise<void> {
    const pending = this.#pending.then(() => this.transmit(frame, signal))
    this.#pending = pending.catch(() => undefined)
    return pending
  }

  private async transmit(frame: LocalInferenceFrame, signal?: AbortSignal): Promise<void> {
    for (let transmission = 0; transmission < MAX_TRANSMISSIONS; transmission += 1) {
      if (signal?.aborted) throw new LocalInferenceApiError('LOCAL_INFERENCE_API_CANCELLED')
      try {
        await this.dependencies.api.submitFrame({ envelope: this.dependencies.envelope(frame), frame }, signal)
        return
      } catch (error) {
        if (!ambiguous(error)) throw error
        if (transmission === MAX_TRANSMISSIONS - 1) throw new LocalInferenceFrameDeliveryError(error)
      }
      try { await delay(RETRY_DELAY_MS * (transmission + 1), undefined, { signal }) }
      catch { throw new LocalInferenceApiError('LOCAL_INFERENCE_API_CANCELLED') }
    }
  }
}
