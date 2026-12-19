import { record, string } from './conversation-model'

export function definitiveChatRefusal(error: unknown) {
  const status = Number(/^HTTP_(\d{3})$/.exec(string(record(error).code))?.[1])
  return status >= 400 && status < 500 && ![401, 408, 429].includes(status)
}

/** Expo rejects with just code and message. Keep HTTP_<status> for callers (including renewal),
 * and unpack the JSON error's machine-readable code independently from the human message. */
export function chatHttpError(error: unknown) {
  const { code, message } = record(error)
  const match = /^HTTP_(\d{3})$/.exec(string(code))
  if (!match || typeof message !== 'string' || !message.startsWith('nessie-http:')) return error
  try {
    const detail = record(JSON.parse(message.slice('nessie-http:'.length)))
    if (typeof detail.code !== 'string' || typeof detail.message !== 'string') return error
    return Object.assign(new Error(detail.message), { code, status: Number(match[1]), errorCode: detail.code })
  } catch { return error }
}
