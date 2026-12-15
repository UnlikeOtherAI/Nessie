import { reportAdminFault } from '../../lib/error-reporting-client'
import { parseServerFrame, type GeminiServerEvent } from './gemini-live-protocol'

const SETUP_TIMEOUT_MS = 15_000

class VoiceSocketError extends Error {
  constructor(message: string, readonly faultCode: 'voice_socket_transport' | 'voice_setup_timeout') {
    super(message)
  }
}

export const reportVoiceCallFailure = (error: unknown): void => {
  if (error instanceof VoiceSocketError && globalThis.navigator?.onLine === false) return
  const faultCode = error instanceof VoiceSocketError ? error.faultCode : 'voice_call_failed'
  reportAdminFault(error, 'voice', { faultCode })
}

export const openVoiceSocket = (options: {
  accessToken: string
  websocketUrl: string
  setup: Record<string, unknown>
  onEvent: (event: GeminiServerEvent) => void
  onClosed: () => void
  onFrameError: (error: unknown) => void
}) => {
  // Ephemeral Gemini credentials travel in the access_token query parameter.
  let socket: WebSocket
  try {
    socket = new WebSocket(`${options.websocketUrl}?access_token=${encodeURIComponent(options.accessToken)}`)
  } catch {
    throw new VoiceSocketError('Could not reach the voice service.', 'voice_socket_transport')
  }
  socket.binaryType = 'arraybuffer'

  const decoder = new TextDecoder()
  const transportError = () => new VoiceSocketError('Could not reach the voice service.', 'voice_socket_transport')
  let acknowledged = false
  let cancelSetup: (() => void) | undefined
  const ready = new Promise<void>((resolve, reject) => {
    // Bound the entire handshake, including a connection that never opens.
    const deadline = setTimeout(() => {
      failSetup(new VoiceSocketError('The voice service did not acknowledge setup.', 'voice_setup_timeout'))
    }, SETUP_TIMEOUT_MS)
    const failSetup = (error: Error) => {
      clearTimeout(deadline)
      cancelSetup = undefined
      reject(error)
    }
    cancelSetup = () => failSetup(new DOMException('The voice connection was replaced or closed.', 'AbortError'))

    socket.onopen = () => {
      try {
        socket.send(JSON.stringify(options.setup))
      } catch {
        failSetup(transportError())
      }
    }
    socket.onerror = () => {
      if (!acknowledged) failSetup(transportError())
    }
    socket.onclose = () => {
      if (acknowledged) options.onClosed()
      else failSetup(transportError())
    }
    socket.onmessage = (message: MessageEvent<ArrayBuffer | string>) => {
      try {
        const raw = typeof message.data === 'string' ? message.data : decoder.decode(message.data)
        const events = parseServerFrame(raw)
        if (!events) {
          reportAdminFault(undefined, 'voice', { faultCode: 'voice_malformed_frame' })
          return
        }
        for (const event of events) {
          if (event.kind === 'setup-complete' && !acknowledged && cancelSetup) {
            clearTimeout(deadline)
            cancelSetup = undefined
            acknowledged = true
            resolve()
            options.onEvent(event)
          } else if (event.kind !== 'setup-complete' && acknowledged) {
            options.onEvent(event)
          }
        }
      } catch (error) {
        options.onFrameError(error)
      }
    }
  })

  return {
    ready,
    send: (payload: Record<string, unknown>) => {
      if (acknowledged && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload))
    },
    close: () => {
      cancelSetup?.()
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null
      socket.close()
    },
  }
}
