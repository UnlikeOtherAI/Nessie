import type { FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import type { KelpieTerminalHook } from '@nessie/runtime/kelpie'
import { sweepKelpieGateway } from '../services/kelpie-housekeeping.js'

/** Fastify owns the recovery timer lifecycle; the sweep remains a domain operation. */
export const registerKelpieHousekeeping = (app: FastifyInstance, deps: {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRingInput
}, onTerminal: KelpieTerminalHook): void => {
  let running = false
  const timer = setInterval(() => {
    if (running) return
    running = true
    void sweepKelpieGateway(deps.prisma, deps.encryptionKeyRing, onTerminal)
      .catch(() => app.log.warn('Kelpie housekeeping could not complete.'))
      .finally(() => { running = false })
  }, 10_000)
  timer.unref()
  app.addHook('onClose', async () => { clearInterval(timer) })
}
