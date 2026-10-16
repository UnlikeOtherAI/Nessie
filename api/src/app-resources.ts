import { createPgListener } from '@nessie/runtime'
import { createRealtimeHub } from './realtime/hub.js'
import { createLocalInferenceRelayHub } from './services/local-inference-wake.js'
import type { AppResourceOwner } from './app-resource-owner.js'

export type AppResourceFactories = {
  createRealtimeHub: typeof createRealtimeHub
  createPgListener: typeof createPgListener
  createLocalInferenceRelayHub: typeof createLocalInferenceRelayHub
}

const defaultFactories: AppResourceFactories = {
  createRealtimeHub,
  createPgListener,
  createLocalInferenceRelayHub,
}

export const createAppResources = async (input: {
  owner: AppResourceOwner
  realtime: Parameters<typeof createRealtimeHub>[0]
  localInference: { prisma: Parameters<typeof createLocalInferenceRelayHub>[0]['prisma']; workerSecret: string | null }
  factories?: Partial<AppResourceFactories>
}) => {
  const factories = { ...defaultFactories, ...input.factories }
  const realtimeHub = await factories.createRealtimeHub(input.realtime)
  input.owner.own(() => realtimeHub.close())

  // The listener belongs to the builder until the relay factory succeeds; on
  // success, ownership transfers to relay.close(), which also stops its timer.
  const listener: ReturnType<typeof createPgListener> = factories.createPgListener(input.realtime.databaseUrl)
  const releaseListener = input.owner.own(() => listener.close())
  const localInferenceRelay = factories.createLocalInferenceRelayHub({ ...input.localInference, listener })
  releaseListener()
  input.owner.own(() => localInferenceRelay.close())

  return { realtimeHub, localInferenceRelay }
}
