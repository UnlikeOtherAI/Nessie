import type { TrustedMailboxImapSmtpConfig } from '@nessie/schemas'

import { mailboxDiscoveryHostname } from './mailbox-discovery-address.js'

const textIn = (source: string, tag: string): string | null => {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(source)
  return match?.[1]?.trim() ?? null
}

type XmlEndpoint = {
  host: string
  port: number
  security: 'tls' | 'starttls'
  username: 'email_address' | 'local_part'
}

const endpointFromXml = (
  body: string,
  kind: 'imap' | 'smtp',
  email?: string,
): XmlEndpoint | null => {
  const tag = kind === 'imap' ? 'incomingServer' : 'outgoingServer'
  const server = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(body)
  if (!server || !new RegExp(`\\btype\\s*=\\s*["']${kind}["']`, 'i').test(server[1] ?? '')) return null
  const content = server[2] ?? ''
  const host = mailboxDiscoveryHostname(textIn(content, 'hostname') ?? '')
  const port = Number(textIn(content, 'port'))
  const socketType = (textIn(content, 'socketType') ?? '').trim().toLowerCase()
  const template = textIn(content, 'username')
  // Some servers expand the requested address before returning the XML.
  // Accept only that exact identity, never an unrelated literal username.
  const username = template === null || template === '%EMAILADDRESS%' || (email && template === email)
    ? 'email_address'
    : template === '%EMAILLOCALPART%' || (email && template === email.split('@')[0]) ? 'local_part' : null
  const security = socketType === 'ssl' || socketType === 'tls'
    ? 'tls' : socketType === 'starttls' ? 'starttls' : null
  if (!host || !Number.isInteger(port) || port < 1 || port > 65_535 || !security || !username) return null
  return { host, port, security, username }
}

/** Parse the narrow reviewed Thunderbird format; declarations are refused. */
export const parseMailboxAutoconfig = (
  body: string,
  email?: string,
): TrustedMailboxImapSmtpConfig | null => {
  if (/<!DOCTYPE|<!ENTITY/i.test(body)) return null
  const imap = endpointFromXml(body, 'imap', email)
  const smtp = endpointFromXml(body, 'smtp', email)
  if (!imap || !smtp || imap.username !== smtp.username) return null
  return {
    imap: { host: imap.host, port: imap.port, security: imap.security },
    smtp: { host: smtp.host, port: smtp.port, security: smtp.security },
    username: imap.username,
  }
}

/**
 * A same-origin HTTPS document may explicitly delegate this domain's mail to
 * another host. The caller must fetch it from the requested domain's standard
 * autoconfig URL with cross-origin redirects refused before using this proof.
 */
export const mailboxAutoconfigDeclaresDomain = (body: string, domain: string): boolean => {
  if (/<!DOCTYPE|<!ENTITY/i.test(body)) return false
  const provider = textIn(body, 'emailProvider')
  if (!provider) return false
  return [...provider.matchAll(/<domain\b[^>]*>([\s\S]*?)<\/domain>/gi)]
    .some((match) => match[1]?.trim().toLowerCase() === domain)
}
