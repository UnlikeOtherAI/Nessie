/** The phone side of the LAN keyboard pairing contract, v1. Pure, so it is tested without a device. */
export type PairingLink = { host: string; port: number; id: string; fingerprint: string; code: string }

export const lanKeys = ['enter', 'backspace', 'tab', 'escape'] as const

const fields = ['v', 'host', 'port', 'id', 'fp', 'code'] as const
const ipv4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/u
const hostname = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/iu
const ipv6 = /^[0-9a-f:]{2,39}$/iu
const token = /^[\x21-\x7e]{1,128}$/u

// A dotted-number host must be a real IPv4 address, not a hostname that happens to look like one.
export const validHost = (host: string) => /^[\d.]+$/u.test(host) ? ipv4.test(host)
  : host.includes(':') ? ipv6.test(host) : hostname.test(host)

/** Lowercase 64-digit hex, accepting the colon-separated form some tools print. */
export const normaliseFingerprint = (value: string): string | null => {
  const hex = value.replaceAll(':', '').toLowerCase()
  return /^[0-9a-f]{64}$/u.test(hex) ? hex : null
}

/** `nessie-dictation://pair?v=1&host=…&port=…&id=…&fp=…&code=…`; anything else, or any doubt, is null. */
export const parsePairingLink = (value: string): PairingLink | null => {
  const match = /^nessie-dictation:\/\/pair\/?\?([^#]*)$/u.exec(value.trim())
  if (!match) return null
  const params = new Map<string, string>()
  for (const part of match[1].split('&')) {
    const separator = part.indexOf('=')
    if (separator < 1) return null
    let key: string, entry: string
    try {
      key = decodeURIComponent(part.slice(0, separator))
      entry = decodeURIComponent(part.slice(separator + 1).replaceAll('+', ' '))
    } catch { return null }
    if (params.has(key)) return null
    params.set(key, entry)
  }
  if (fields.some((field) => !params.has(field)) || params.get('v') !== '1') return null
  const host = params.get('host')!
  const port = Number(params.get('port'))
  const id = params.get('id')!
  const fingerprint = normaliseFingerprint(params.get('fp')!)
  const code = params.get('code')!
  if (!validHost(host) || !/^\d{1,5}$/u.test(params.get('port')!) || port < 1 || port > 65535) return null
  if (!token.test(id) || !token.test(code) || fingerprint === null) return null
  return { host, port, id, fingerprint, code }
}

/** The hand-typed fallback code shown on the computer. */
export const validManualCode = (value: string) => /^\d{6}$/u.test(value)

/** First 16 hex digits in groups of four, for comparing with the fingerprint the computer shows. */
export const shortFingerprint = (fingerprint: string) =>
  (fingerprint.toUpperCase().slice(0, 16).match(/.{1,4}/gu) ?? []).join(' ')
