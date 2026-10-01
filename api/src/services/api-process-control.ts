import { randomUUID } from 'node:crypto'
import { assertCompiledApiRateLimits, type ApiRequestRateLimitCounter,
  type NessieConfig, type resolveEncryptionKeyRing } from '@nessie/config'
import { disconnectControlPools } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'

import {
  createApiRequestRateLimitCounter, createDeepSignalMcpIdentityServiceFromEnv,
  createWorkerControlServices, createWorkerDispatchRuntime,
  createWorkerTeamAuthorityRuntime, createLocalBootstrapControl,
  installPersonalSettingsRelay, loadUoaDelegatedIdentitySettings,
  type DeepSignalMcpIdentityService, type LocalBootstrapControl, type WorkerDispatchRuntime,
} from '@nessie/runtime'

import { startApiMaintenance } from './api-maintenance.js'

type ApiProcessContext = Readonly<{
  config: NessieConfig
  prisma: PrismaClient
  encryptionKeyRing: ReturnType<typeof resolveEncryptionKeyRing>
}>

export type ApiProcessControl = Readonly<{
  deepSignalMcpIdentity: DeepSignalMcpIdentityService | null
  runtime: WorkerDispatchRuntime
  requestRateLimitCounter: ApiRequestRateLimitCounter
  localBootstrapControl: LocalBootstrapControl | undefined
  readonly operationalReady: boolean
  activateOperationalServices: () => Promise<void>
  startMaintenance: () => void
  attachEmbeddedWorker: (worker: Readonly<{ stop: () => Promise<void> }>) => void
  close: () => Promise<void>
}>

/** Drain real process authority before ending the shared transport and database pools. */
export const closeApiProcessResources = async (
  processControl: ApiProcessControl | undefined, hub: Readonly<{ close: () => Promise<void> }> | undefined,
  disconnectPrisma: () => Promise<void>,
): Promise<void> => {
  try { await processControl?.close() }
  finally {
    try { await hub?.close() }
    finally {
      try { if (processControl) await disconnectControlPools() }
      finally { await disconnectPrisma() }
    }
  }
}

/** A real API process owns its BOOT, fixed housekeeping and the one UOA settings relay. */
export const startApiProcessControl = async (
  context: ApiProcessContext,
): Promise<ApiProcessControl> => {
  const { config, prisma, encryptionKeyRing } = context
  assertCompiledApiRateLimits(config.api.rateLimit)
  const settings = loadUoaDelegatedIdentitySettings(process.env)
  const uoaConfigured = config.auth.providers.some((provider) => provider.enabled && provider.type !== 'local-bootstrap')
  if (uoaConfigured && !settings) throw new Error('The deployment UOA settings relay is unavailable.')
  if (process.env.NESSIE_MODE === undefined) process.env.NESSIE_MODE = config.mode
  const authority = createWorkerTeamAuthorityRuntime({ settings, uoaConfigured })
  const runtime = await createWorkerDispatchRuntime({ workerInstanceId: randomUUID(),
    authorizeClaim: authority.authorizeClaim })
  let stopMaintenance: (() => Promise<void>) | undefined
  let embeddedWorker: Readonly<{ stop: () => Promise<void> }> | undefined
  let closing: Promise<void> | undefined
  try {
    const deepSignalMcpIdentity = createDeepSignalMcpIdentityServiceFromEnv(prisma)
    const controls = createWorkerControlServices(runtime)
    const installation = createLocalBootstrapControl(runtime)
    const localBootstrapControl = config.mode === 'local' && !uoaConfigured && !settings
      ? installation : undefined
    let operationalReady = false, activation: Promise<void> | undefined
    const activateOperationalServices = (): Promise<void> => {
      if (closing) return Promise.reject(new Error('The original API process is closing.'))
      return activation ??= (async () => {
        if (!await installation.isOperationalReady()) {
          throw new Error('The offline installation has not completed its original setup.')
        }
        let validated = false
        await runtime.runControlTick('deepsignal_key_separation', async () => {
          if (deepSignalMcpIdentity) await deepSignalMcpIdentity.validateStoredCredentialSeparation(runtime)
          else await controls.deepSignalKeySeparation()
          validated = true
        })
        if (!validated) throw new Error('The original deployment credential validation did not complete.')
        if (settings) installPersonalSettingsRelay({ keyRing: encryptionKeyRing, settings })
        operationalReady = true
      })().catch((error) => { activation = undefined; throw error })
    }
    if (localBootstrapControl) {
      const phase = await localBootstrapControl.readPhase()
      if (phase === 'unprepared' || phase === 'invalidated') {
        throw new Error('The original local installation needs offline preparation or audited installed identity.')
      }
      if (phase === 'installed') await activateOperationalServices()
    } else await activateOperationalServices()
    return Object.freeze({
      deepSignalMcpIdentity, runtime, requestRateLimitCounter: createApiRequestRateLimitCounter(runtime),
      localBootstrapControl, get operationalReady() { return operationalReady }, activateOperationalServices,
      startMaintenance: () => {
        if (closing || stopMaintenance || !operationalReady) {
          throw new Error('API maintenance needs the installed original process and may start only once.')
        }
        stopMaintenance = startApiMaintenance(runtime, encryptionKeyRing)
      },
      attachEmbeddedWorker: (worker) => {
        if (closing || embeddedWorker || !operationalReady) throw new Error('The installed embedded worker is already attached or closing.')
        embeddedWorker = worker
      },
      close: () => closing ??= (async () => {
        try { await stopMaintenance?.() }
        finally {
          try { await embeddedWorker?.stop() }
          finally { await runtime.close() }
        }
      })(),
    })
  } catch (error) {
    await runtime.close()
    throw error
  }
}
