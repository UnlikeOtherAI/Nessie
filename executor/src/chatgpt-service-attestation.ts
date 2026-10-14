import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash, createPublicKey } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { ExecutorChatgptDelegationChallengeRequestSchema, ExecutorChatgptDelegationChallengeSchema,
  ExecutorChatgptDelegationConfirmSchema, ExecutorChatgptContextSchema, canonicalExecutorJson } from '@nessie/schemas'
import { loadExecutorState } from './state-store.js'
import { packagedNativeHelperPath } from './state-security.js'
import { signExecutorDaemonPayload } from './daemon-signature.js'
import { executorApi } from './api-client.js'
import { randomOAuthValue } from './chatgpt-oauth-provider.js'

const Operation = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('prepare'), profileId: z.string().uuid(), publicKey: z.string().min(32).max(1024) })
    .strict(),
  z.object({ operation: z.literal('confirm'), challengeId: z.string().uuid(), digest: z.string().regex(/^[a-f0-9]{64}$/u),
    companionSignature: z.string().min(32).max(1024) }).strict(),
])
const execute = promisify(execFile)

/** Machine-only attestation. The native pipe separately authenticates the exact pairing-owner SID. */
export const runChatgptServiceAttestation = async (args: string[]): Promise<boolean> => {
  if (args[0] !== 'personal-chatgpt-service') return false
  if (process.platform !== 'win32' || process.env.NESSIE_EXECUTOR_PACKAGED_CLI !== '1'
    || args.length !== 4 || args[1] !== '--operation-stdin' || args[2] !== '--state-dir'
    || !isAbsolute(args[3] ?? '')) throw new Error('chatgpt_service_context_required')
  const context = await execute(packagedNativeHelperPath(), ['verify-service-context'], {
    timeout: 5000, maxBuffer: 4096, windowsHide: true,
    env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR },
  })
  z.object({ status: z.literal('verified'), code: z.null().optional() }).strict().parse(JSON.parse(context.stdout))
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of process.stdin) {
    const part = Buffer.from(chunk as Uint8Array)
    bytes += part.length
    if (bytes > 16 * 1024) throw new Error('chatgpt_service_operation_invalid')
    chunks.push(part)
  }
  const operation = Operation.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  const state = await loadExecutorState(args[3]!)
  if (!state.connectionEpoch) throw new Error('chatgpt_service_pairing_unavailable')
  const base = { executorId: state.executorId, connectionEpoch: state.connectionEpoch,
    observedAt: new Date().toISOString(), nonce: randomOAuthValue() }
  const assertPairingCurrent = async () => {
    const current = await loadExecutorState(args[3]!)
    if (current.executorId !== state.executorId || current.apiBaseUrl !== state.apiBaseUrl
      || current.connectionEpoch !== state.connectionEpoch || current.machinePublicKey !== state.machinePublicKey
      || current.machinePrivateKey !== state.machinePrivateKey) throw new Error('chatgpt_service_pairing_fenced')
  }
  if (operation.operation === 'prepare') {
    const keyBytes = Buffer.from(operation.publicKey, 'base64url')
    const publicKey = createPublicKey({ format: 'der', type: 'spki', key: keyBytes })
    if (publicKey.asymmetricKeyType !== 'ed25519'
      || publicKey.export({ format: 'der', type: 'spki' }).toString('base64url') !== operation.publicKey) {
      throw new Error('chatgpt_service_companion_key_invalid')
    }
    const request = { ...base, profileId: operation.profileId, publicKey: operation.publicKey,
      serverOrigin: new URL(state.apiBaseUrl).origin }
    const challenge = ExecutorChatgptDelegationChallengeSchema.parse(await executorApi.personalChatgpt(state.apiBaseUrl,
      'challenge', ExecutorChatgptDelegationChallengeRequestSchema.parse({ ...request,
        signature: signExecutorDaemonPayload(state.machinePrivateKey, 'chatgpt.challenge', request) })))
    const { digest, ...authority } = challenge
    if (challenge.executorId !== state.executorId || challenge.profileId !== operation.profileId
      || challenge.connectionEpoch !== state.connectionEpoch
      || challenge.principal.serverOrigin !== request.serverOrigin
      || challenge.publicKeyFingerprint !== `sha256:${createHash('sha256').update(keyBytes).digest('hex')}`
      || Date.parse(challenge.expiresAt) <= Date.now() || Date.parse(challenge.expiresAt) > Date.now() + 60_000
      || digest !== createHash('sha256').update(canonicalExecutorJson(authority)).digest('hex')) {
      throw new Error('chatgpt_service_challenge_fenced')
    }
    await assertPairingCurrent()
    process.stdout.write(`${JSON.stringify(challenge)}\n`)
  } else {
    const request = { ...base, challengeId: operation.challengeId, digest: operation.digest,
      companionSignature: operation.companionSignature }
    const delegated = ExecutorChatgptContextSchema.parse(await executorApi.personalChatgpt(state.apiBaseUrl,
      'delegate', ExecutorChatgptDelegationConfirmSchema.parse({ ...request,
        signature: signExecutorDaemonPayload(state.machinePrivateKey, 'chatgpt.delegate', request) })))
    if (delegated.executorId !== state.executorId || delegated.connectionEpoch !== state.connectionEpoch
      || delegated.nonce !== request.nonce || delegated.principal.serverOrigin !== new URL(state.apiBaseUrl).origin
      || Date.parse(delegated.expiresAt) <= Date.now() || Date.parse(delegated.expiresAt) > Date.now() + 15 * 60_000) {
      throw new Error('chatgpt_service_delegation_fenced')
    }
    await assertPairingCurrent()
    process.stdout.write(`${JSON.stringify(delegated)}\n`)
  }
  return true
}
