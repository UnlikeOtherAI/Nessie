import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { loadConfig } from '@nessie/config'
import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { createModelClient, createWorkerControlServices, createWorkerDispatchRuntime,
  createWorkerTeamAuthorityRuntime } from '@nessie/runtime'
import { withWorkerClaim } from '../authority/claim-context.js'
import { bindPrismaToWorkerClaims } from '../authority/claim-prisma.js'
import { sweepMessageEmbeddings } from './message-embedding-sweep.js'

const run = async (): Promise<void> => {
  if (process.argv.slice(2).length) {
    throw new Error('history:backfill-messages runs one fixed pending-message sweep and accepts no arguments.')
  }
  const config = loadConfig()
  const dispatch = await createWorkerDispatchRuntime({ workerInstanceId: randomUUID(),
    authorizeClaim: createWorkerTeamAuthorityRuntime().authorizeClaim })
  let modelClient: ReturnType<typeof createModelClient> | undefined
  let examined = 0
  let queued = 0
  try {
    const controlServices = createWorkerControlServices(dispatch)
    if (config.mode !== 'local' || process.env.DEEPSIGNAL_MCP_APP_KEY?.trim()) {
      let checked = false
      await dispatch.runControlTick('deepsignal_key_separation', async () => {
        await controlServices.deepSignalKeySeparation()
        checked = true
      })
      if (!checked) throw new Error('The original worker DeepSignal startup check did not run.')
    }
    const prisma = bindPrismaToWorkerClaims(getPrismaClient({ connectionLimit: 1, log: [] }))
    modelClient = createModelClient(config.model, { embedding: config.embedding })
    const embeddingModel = modelClient.embeddingModel
    await dispatch.runTeamSweep('pending_message_embedding', (target, authority) =>
      withWorkerClaim(authority, () => authority.runWithFreshClaimAuthority(async () => {
        examined += 1
        queued += await sweepMessageEmbeddings(prisma, {
          embeddingModel, messageId: target.id, limit: 1,
        })
      })))
    process.stdout.write(`${JSON.stringify({ examined, queued })}\n`)
  } finally {
    try { modelClient?.close() } finally {
      try { await dispatch.close() } finally { await disconnectPrismaClient() }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void run()
}
