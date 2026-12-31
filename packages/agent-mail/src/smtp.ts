import type { Socket } from 'node:net'

import { normalizeAddress } from './address.js'
import { dialPlain, dialTls, MailDialError, upgradeToTls, type DialOptions, type MailEndpoint } from './dial.js'
import { MailWire } from './wire.js'

/**
 * A minimal SMTP submission client — EHLO, STARTTLS, AUTH, then messages.
 *
 * Hand-written rather than delegated to a mail library for one reason that
 * matters: this connection must be dialled by a just-vetted IP with SNI pinned
 * to the configured hostname (see `dial.ts`), and a library that owns its own
 * socket cannot be given that. Everything else here is deliberately small —
 * submission to a configured server, no relaying, no queueing, no retries.
 *
 * The MIME itself is built by `buildOutboundMime`, the same builder the hosted
 * SES mailbox uses. Two message builders would drift.
 */

/** The step of the conversation a reply answered: before any message, or one step of handing one over. */
export type SmtpStage = 'session' | 'mail' | 'rcpt' | 'data' | 'body'

export class SmtpError extends Error {
  /** The step the server refused; a sender of many messages reads a refusal by where it came. */
  readonly stage: SmtpStage

  /** The reply's RFC 3463 status (`5.1.1`), when the server sent one that agrees with its code. */
  readonly enhanced: string | null

  /** The reply as the server wrote it, code first; null when the failure was not a reply. */
  readonly reply: string | null

  constructor(
    message: string,
    readonly code: number | null,
    /** Auth failures are the connection's problem to fix, not a transient. */
    readonly kind: 'auth' | 'protocol' | 'recipient' | 'transient' | 'size',
    /** Once DATA is accepted, a lost response can no longer safely be retried. */
    readonly deliveryMayHaveStarted = false,
    answered: { stage?: SmtpStage; enhanced?: string | null; reply?: string | null } = {},
  ) {
    super(message)
    this.name = 'SmtpError'
    this.stage = answered.stage ?? 'session'
    this.enhanced = answered.enhanced ?? null
    this.reply = answered.reply ?? null
  }
}

type SmtpReply = { code: number; lines: string[]; original: Buffer | null }
const MAX_RETAINED_REPLY_BYTES = 8192

/**
 * RFC 2034: an enhanced status opens the reply text and its class repeats the
 * reply code's. One that disagrees with the code says nothing reliable.
 */
const enhancedStatus = (reply: SmtpReply): string | null => {
  const status = /^([245])\.\d{1,3}\.\d{1,3}(?=\s|$)/.exec(reply.lines[0] ?? '')
  return status && status[1] === String(reply.code)[0] ? status[0] : null
}

const replyText = (reply: SmtpReply): string => `${reply.code} ${reply.lines[0] ?? ''}`.trim()

const answeredAt = (stage: SmtpStage, reply: SmtpReply) =>
  ({ enhanced: enhancedStatus(reply), reply: replyText(reply), stage })

const readReply = async (wire: MailWire, timeoutMs?: number, retainOriginal = false): Promise<SmtpReply> => {
  const lines: string[] = []
  const original: Buffer[] = []
  let byteLength = 0
  for (;;) {
    const bytes = retainOriginal ? await wire.readLineBytes(timeoutMs) : null
    const line = bytes?.toString('utf8') ?? await wire.readLine(timeoutMs)
    if (bytes) {
      byteLength += bytes.length + 2
      if (byteLength <= MAX_RETAINED_REPLY_BYTES) original.push(bytes, Buffer.from('\r\n'))
    }
    const code = Number(line.slice(0, 3))
    if (!Number.isInteger(code)) {
      throw new SmtpError('The mail server sent a reply we could not read.', null, 'protocol')
    }
    lines.push(line.slice(4))
    // `250-` continues the reply; `250 ` ends it.
    if (line[3] !== '-') return { code, lines,
      original: retainOriginal && byteLength <= MAX_RETAINED_REPLY_BYTES ? Buffer.concat(original, byteLength) : null }
  }
}

const expect = async (
  wire: MailWire,
  ok: (code: number) => boolean,
  what: string,
  stage: SmtpStage = 'session',
  deliveryMayHaveStarted = false,
  timeoutMs?: number,
  retainOriginal = false,
) => {
  const reply = await readReply(wire, timeoutMs, retainOriginal)
  if (!ok(reply.code)) {
    const kind = reply.code >= 500 ? 'protocol' : 'transient'
    throw new SmtpError(
      `${what} (${replyText(reply)})`, reply.code, kind, deliveryMayHaveStarted, answeredAt(stage, reply),
    )
  }
  return reply
}

const command = async (
  wire: MailWire,
  line: string,
  ok: (code: number) => boolean,
  what: string,
  stage: SmtpStage = 'session',
): Promise<SmtpReply> => {
  wire.write(`${line}\r\n`)
  return expect(wire, ok, what, stage)
}

const authMechanisms = (reply: SmtpReply): Set<string> => {
  const found = new Set<string>()
  for (const line of reply.lines) {
    if (!/^auth\b/i.test(line)) continue
    for (const mechanism of line.slice(4).trim().split(/\s+/)) {
      found.add(mechanism.toUpperCase())
    }
  }
  return found
}

const authenticate = async (
  wire: MailWire,
  capabilities: SmtpReply,
  credentials: { username: string; password: string },
): Promise<void> => {
  const mechanisms = authMechanisms(capabilities)
  // A 4yz is a server that cannot check the sign-in now; only a definite no is about the password.
  const failure = (code: number | null, detail: string): SmtpError => code !== null && code >= 400 && code < 500
    ? new SmtpError(`The mail server could not check the sign-in (${detail}).`, code, 'transient')
    : new SmtpError(`The mail server rejected the username or password (${detail}).`, code, 'auth')

  if (mechanisms.has('PLAIN') || mechanisms.size === 0) {
    const token = Buffer.from(
      `\0${credentials.username}\0${credentials.password}`,
      'utf8',
    ).toString('base64')
    wire.write(`AUTH PLAIN ${token}\r\n`)
    const reply = await readReply(wire)
    if (reply.code === 235) return
    if (!mechanisms.has('LOGIN')) throw failure(reply.code, reply.lines[0] ?? 'AUTH PLAIN')
  }

  if (mechanisms.has('LOGIN')) {
    wire.write('AUTH LOGIN\r\n')
    const prompt = await readReply(wire)
    if (prompt.code !== 334) throw failure(prompt.code, 'AUTH LOGIN')
    wire.write(`${Buffer.from(credentials.username, 'utf8').toString('base64')}\r\n`)
    const passwordPrompt = await readReply(wire)
    if (passwordPrompt.code !== 334) throw failure(passwordPrompt.code, 'username')
    wire.write(`${Buffer.from(credentials.password, 'utf8').toString('base64')}\r\n`)
    const result = await readReply(wire)
    if (result.code === 235) return
    throw failure(result.code, result.lines[0] ?? 'password')
  }

  throw new SmtpError(
    'The mail server offers no password authentication we can use.',
    null,
    'auth',
  )
}

/** SMTP ends the body with a lone `.`, so a body line of `.` must be escaped. */
const dotStuff = (mime: string): string =>
  mime.replace(/\r\n/g, '\n').split('\n').map((line) => (line.startsWith('.') ? `.${line}` : line))
    .join('\r\n')

const envelopeAddress = (label: string, value: string): string => {
  if (/[\r\n]/.test(value)) throw new SmtpError(`${label} cannot contain a line break.`, null, 'protocol')
  const normalized = normalizeAddress(value)
  if (!normalized || normalized !== value.trim().toLowerCase()) {
    throw new SmtpError(`${label} must be a bare email address.`, null, 'protocol')
  }
  return normalized
}

const clientName = (value: string): string => {
  if (!/^[a-z0-9.-]+$/i.test(value) || /[\r\n]/.test(value)) {
    throw new SmtpError('SMTP client name is invalid.', null, 'protocol')
  }
  return value
}

export type SmtpSession = {
  wire: MailWire
  capabilities: SmtpReply
  close(): void
}

/**
 * Connect, upgrade, and authenticate. Split from sending so the connection test
 * can prove exactly this much works without putting a message in anybody's
 * inbox.
 */
export const openSmtpSession = async (
  endpoint: MailEndpoint,
  credentials: { username: string; password: string },
  options: DialOptions & { clientName: string; maxBufferBytes?: number },
): Promise<SmtpSession> =>
  runSmtpHandshake(
    endpoint.security === 'tls'
      ? await dialTls(endpoint, options)
      : await dialPlain(endpoint, options),
    endpoint,
    credentials,
    options,
  )

/**
 * The protocol half, on an already-open socket.
 *
 * Split from the dial so the conversation can be exercised against a fake
 * server without a seam that would let a caller skip the address vetting —
 * `dialPlain`/`dialTls` stay the only way a connection is made, and their
 * refusals are tested on their own.
 */
export const runSmtpHandshake = async (
  connected: Socket,
  endpoint: MailEndpoint,
  credentials: { username: string; password: string },
  options: DialOptions & { clientName: string; maxBufferBytes?: number },
): Promise<SmtpSession> => {
  const greetingName = clientName(options.clientName)
  const wireOptions = {
    maxBufferBytes: options.maxBufferBytes ?? 1_000_000,
    timeoutMs: options.timeoutMs,
  }
  let socket: Socket = connected
  let wire = new MailWire(socket, wireOptions)

  try {
    await expect(wire, (code) => code === 220, 'The mail server refused the connection')
    let capabilities = await command(
      wire,
      `EHLO ${greetingName}`,
      (code) => code === 250,
      'The mail server rejected our greeting',
    )

    if (endpoint.security === 'starttls') {
      if (!capabilities.lines.some((line) => /^starttls\b/i.test(line))) {
        // Never silently continue in plaintext: the credential is next.
        throw new SmtpError(
          'The mail server does not offer STARTTLS, so the password would be sent in the clear.',
          null,
          'protocol',
        )
      }
      await command(wire, 'STARTTLS', (code) => code === 220, 'STARTTLS was refused')
      socket = await upgradeToTls(socket, endpoint.host, options)
      wire = MailWire.reattach(wire, socket)
      // Capabilities before TLS are unauthenticated and must be discarded.
      capabilities = await command(
        wire,
        `EHLO ${greetingName}`,
        (code) => code === 250,
        'The mail server rejected our greeting after TLS',
      )
    }

    await authenticate(wire, capabilities, credentials)
    return { capabilities, close: () => wire.close(), wire }
  } catch (error) {
    wire.close()
    throw error
  }
}

type SmtpMessage = { from: string; recipients: string[]; mime: string }

export type SmtpDeliveryOptions = {
  /**
   * How long to wait for the answer to the body, when longer than one read's
   * deadline. It is the one read whose loss cannot be made good: giving up on
   * it leaves a message that may have been delivered and can never be resent.
   */
  bodyAnswerTimeoutMs?: number
  /** Actual bytes of the final positive SMTP DATA response, bounded at the wire. */
  onAccepted?: (original: Buffer, observedAt: Date) => void
}

/** One mail transaction. `handover.body` turns true the moment the body starts to leave. */
const transact = async (
  session: SmtpSession,
  message: SmtpMessage,
  handover: { body: boolean },
  options: SmtpDeliveryOptions = {},
): Promise<void> => {
  const { wire } = session
  const from = envelopeAddress('SMTP sender', message.from)
  const recipients = message.recipients.map((recipient) => envelopeAddress('SMTP recipient', recipient))
  // RFC 1870 counts the encoded message with CRLF, before dot stuffing.
  const size = session.capabilities.lines.find(line => /^SIZE +[0-9]+$/i.test(line))
  const maximum = Number(size?.split(/ +/)[1])
  if (maximum > 0 && Buffer.byteLength(message.mime.replace(/(?<!\r)\n/g, '\r\n')) + 2 > maximum) {
    throw new SmtpError(`The encoded message exceeds the SMTP server limit of ${maximum} bytes.`, null, 'size')
  }
  await command(
    wire,
    `MAIL FROM:<${from}>`,
    (code) => code === 250,
    'The mail server rejected the sender',
    'mail',
  )
  for (const recipient of recipients) {
    wire.write(`RCPT TO:<${recipient}>\r\n`)
    const reply = await readReply(wire)
    if (reply.code !== 250 && reply.code !== 251) {
      throw new SmtpError(
        `The mail server rejected ${recipient} (${replyText(reply)})`,
        reply.code,
        'recipient',
        false,
        answeredAt('rcpt', reply),
      )
    }
  }
  await command(wire, 'DATA', (code) => code === 354, 'The mail server refused the message body', 'data')
  handover.body = true
  wire.write(`${dotStuff(message.mime)}\r\n.\r\n`)
  const accepted = await expect(
    wire, (code) => code === 250, 'The mail server did not accept the message', 'body', true,
    options.bodyAnswerTimeoutMs, options.onAccepted !== undefined,
  )
  const original = accepted.original
  if (original && /^(?:250-[^\r\n]*\r\n)*250(?: [^\r\n]*)?\r\n$/.test(original.toString('latin1')))
    options.onAccepted?.(original, new Date())
}

/** A connection that failed before the body left delivered nothing, and says so in its type. */
export const failedBeforeDelivery = (error: unknown): SmtpError | MailDialError =>
  error instanceof SmtpError || error instanceof MailDialError ? error
    : new SmtpError('The mail server stopped answering before it was given the message.', null, 'transient')

/** A 4yz or 5yz is the server saying no. Any other failure says nothing about the message. */
export const answeredNo = (error: unknown): error is SmtpError =>
  error instanceof SmtpError && error.code !== null && error.code >= 400 && error.code < 600

/**
 * Once the body has left, only a "no" says it was not delivered: silence, a
 * lost connection or an answer nobody can read all leave that open.
 */
export const sendOverSmtp = async (session: SmtpSession, message: SmtpMessage,
  options?: SmtpDeliveryOptions): Promise<void> => {
  const handover = { body: false }
  try {
    await transact(session, message, handover, options)
  } catch (error) {
    if (!handover.body) throw failedBeforeDelivery(error)
    throw answeredNo(error) ? error
      : new SmtpError('The mail server took the message and gave no answer we could read.', null, 'transient', true,
        { stage: 'body' })
  }
}

/** What became of one message on a session that carries several. */
export type SmtpDelivery =
  | { outcome: 'accepted' }
  /** The server answered no, so nothing was delivered. `sessionOpen`: it will take the next message. */
  | { outcome: 'refused'; error: SmtpError; sessionOpen: boolean }
  /** The body was handed over and no answer was read: delivered or not, nobody here can say. */
  | { outcome: 'unknown'; error: unknown }

/**
 * A refused message leaves its transaction half open, and a second `MAIL FROM`
 * inside one is itself refused. `421` is the server closing the channel
 * (RFC 5321 section 3.8), so nothing more is asked of it.
 */
const sessionSurvives = async (session: SmtpSession, refusal: SmtpError): Promise<boolean> => {
  if (refusal.code === 421) return false
  try {
    await command(session.wire, 'RSET', (code) => code === 250, 'The mail server refused to reset')
    return true
  } catch {
    return false
  }
}

/**
 * One message of several over the same session. A reply is an answer, whatever
 * it says: only silence after the body left is unknown. A connection that
 * fails before then delivered nothing, and throws.
 */
export const deliverOverSmtp = async (
  session: SmtpSession,
  message: SmtpMessage,
  options: SmtpDeliveryOptions = {},
): Promise<SmtpDelivery> => {
  const handover = { body: false }
  try {
    await transact(session, message, handover, options)
    return { outcome: 'accepted' }
  } catch (error) {
    if (error instanceof SmtpError && error.kind === 'size') {
      return { error, outcome: 'refused', sessionOpen: true }
    }
    // Only a 4yz or 5yz is a "no". Anything else where a reply belongs — a
    // stray 2yz, a line with no code — says nothing about the message, and
    // after the body it must not be read as "not delivered".
    if (answeredNo(error)) {
      return { error, outcome: 'refused', sessionOpen: await sessionSurvives(session, error) }
    }
    if (handover.body) return { error, outcome: 'unknown' }
    throw error
  }
}

export const closeSmtpSession = (session: SmtpSession): void => {
  try {
    session.wire.write('QUIT\r\n')
  } catch {
    // The message is already accepted; a failed QUIT changes nothing.
  }
  session.close()
}
