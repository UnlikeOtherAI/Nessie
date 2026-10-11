import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject, sign } from 'node:crypto'
import {
  canonicalExecutorJson,
  canonicalExecutorPayload,
  ExecutorEnrollmentRequestSchema,
  type ExecutorEnrollmentRequest,
  type ExecutorSignedDescriptor,
} from '@nessie/schemas'
import { executorApi } from './api-client.js'
import { buildSignedDescriptor } from './descriptor.js'
import {
  clearExecutorPreparedPairing,
  loadExecutorPreparedPairing,
  saveExecutorPreparedPairing,
  saveExecutorState,
  type ExecutorLocalState,
  type ExecutorPreparedPairing,
} from './state-store.js'
import { executorWorkspaceFolderNames, type ExecutorWorkspaceFolder } from './workspace-folders.js'
import { configureExecutorWorkspaceFolders, initialLocalPolicy } from './local-policy-configuration.js'
const rawEd25519PublicKey = (publicKey: KeyObject): string =>
  publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url')

export type PairExecutorInput = {
  apiBaseUrl: string
  challenge: string
  enrollmentId: string
  stateDir: string
  workspaceFolders: readonly ExecutorWorkspaceFolder[]
}

export const sameWorkspaceFolders = (
  left: readonly ExecutorWorkspaceFolder[],
  right: readonly ExecutorWorkspaceFolder[],
): boolean => (
  left.length === right.length
  && left.every((folder, index) => folder.name === right[index]?.name && folder.path === right[index]?.path)
)

type PairExecutorDependencies = {
  clearPrepared: (stateDir: string) => Promise<void>
  loadPrepared: (stateDir: string) => Promise<ExecutorPreparedPairing | null>
  savePrepared: (stateDir: string, prepared: ExecutorPreparedPairing) => Promise<void>
  saveState: (stateDir: string, state: ExecutorLocalState) => Promise<void>
  submitEnrollment: (
    baseUrl: string,
    request: ExecutorEnrollmentRequest,
  ) => Promise<{ executorId: string; fingerprint: string }>
}

const pairExecutorDependencies: PairExecutorDependencies = {
  clearPrepared: clearExecutorPreparedPairing,
  loadPrepared: loadExecutorPreparedPairing,
  savePrepared: saveExecutorPreparedPairing,
  saveState: saveExecutorState,
  submitEnrollment: executorApi.submitEnrollment,
}

const preparePairing = (
  input: PairExecutorInput,
  workspaceFolders: ExecutorWorkspaceFolder[],
): ExecutorPreparedPairing => {
  const keys = generateKeyPairSync('ed25519')
  const machinePublicKey = rawEd25519PublicKey(keys.publicKey)
  const descriptor = buildSignedDescriptor(
    keys.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
    { ...initialLocalPolicy, workspaceFolders: executorWorkspaceFolderNames(workspaceFolders) },
  )
  const digest = `sha256:${createHash('sha256')
    .update(canonicalExecutorJson(descriptor.descriptor))
    .digest('hex')}`
  const request = ExecutorEnrollmentRequestSchema.parse({
    challenge: input.challenge,
    descriptor,
    enrollmentId: input.enrollmentId,
    machinePublicKey,
    proof: sign(
      null,
      Buffer.from(canonicalExecutorPayload('nessie.executor.enrollment.v1', {
        challenge: input.challenge,
        descriptorDigest: digest,
        enrollmentId: input.enrollmentId,
        machinePublicKey,
      })),
      keys.privateKey,
    ).toString('base64url'),
  })
  return {
    apiBaseUrl: input.apiBaseUrl,
    enrollmentId: input.enrollmentId,
    machinePrivateKey: keys.privateKey.export({
      format: 'der',
      type: 'pkcs8',
    }).toString('base64url'),
    request,
    workspaceFolders,
  }
}

const assertPreparedPairingMatches = (
  input: PairExecutorInput,
  workspaceFolders: readonly ExecutorWorkspaceFolder[],
  prepared: ExecutorPreparedPairing,
): void => {
  let storedPublicKey: string
  try {
    const privateKey = createPrivateKey({
      format: 'der',
      key: Buffer.from(prepared.machinePrivateKey, 'base64url'),
      type: 'pkcs8',
    })
    storedPublicKey = rawEd25519PublicKey(createPublicKey(privateKey))
  } catch {
    throw new Error('Executor pairing state contains an invalid private key.')
  }
  if (
    prepared.apiBaseUrl !== input.apiBaseUrl
    || prepared.enrollmentId !== input.enrollmentId
    || prepared.request.enrollmentId !== prepared.enrollmentId
    || prepared.request.challenge !== input.challenge
    || prepared.request.machinePublicKey !== storedPublicKey
    || !sameWorkspaceFolders(prepared.workspaceFolders, workspaceFolders)
  ) {
    throw new Error(
      'This executor state directory contains a different unfinished pairing. '
      + 'Complete that pairing before starting another.',
    )
  }
}

export const pairExecutor = async (
  input: PairExecutorInput,
  dependencies: PairExecutorDependencies = pairExecutorDependencies,
): Promise<{ fingerprint: string }> => {
  const workspaceFolders = await configureExecutorWorkspaceFolders(input.workspaceFolders)
  let prepared = await dependencies.loadPrepared(input.stateDir)
  if (prepared) {
    assertPreparedPairingMatches(input, workspaceFolders, prepared)
  } else {
    prepared = preparePairing(input, workspaceFolders)
    // No enrollment request may leave the host until its exact key and proof
    // can survive a lost response or process restart.
    await dependencies.savePrepared(input.stateDir, prepared)
  }
  const pending = await dependencies.submitEnrollment(prepared.apiBaseUrl, prepared.request)
  const state: ExecutorLocalState = {
    apiBaseUrl: prepared.apiBaseUrl,
    descriptor: {
      ...initialLocalPolicy,
      workspaceFolders: executorWorkspaceFolderNames(prepared.workspaceFolders),
    },
    executorId: pending.executorId,
    machinePrivateKey: prepared.machinePrivateKey,
    machinePublicKey: prepared.request.machinePublicKey,
    workspaceFolders: prepared.workspaceFolders,
  }
  await dependencies.saveState(input.stateDir, state)
  await dependencies.clearPrepared(input.stateDir)
  return { fingerprint: pending.fingerprint }
}

export const signedDescriptorForState = (state: ExecutorLocalState): ExecutorSignedDescriptor =>
  buildSignedDescriptor(state.machinePrivateKey, state.descriptor)

export {
  configureExecutorWorkspaceFolders,
  COW_WORKSPACE_OPERATION_KEYS,
  BROWSER_OPERATION_KEYS,
  CODING_OPERATION_KEYS,
  COMMAND_OPERATION_KEY,
  MCP_OPERATION_KEYS,
  configureExecutorLocalPolicy,
  configureExecutorBrowserSandbox,
  configureExecutorCodexSandbox,
} from './local-policy-configuration.js'
