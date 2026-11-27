import type { FastifyReply } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FinanceNativeRuntime } from '../finance-native-access.js'
import type { FinanceNativeArtifactRead, FinanceNativeArtifactService } from './index.js'

/** Owner 14 supplies its canonical selected-team actor and parsed route request. No public URL or redirect. */
export async function sendFinanceNativeArtifact(service: FinanceNativeArtifactService, reply: FastifyReply,
  actor: AuthorizedActionContext, input: FinanceNativeArtifactRead,
  headers: { range?: string; ifRange?: string } = {}, runtime?: FinanceNativeRuntime) {
  const opened = await service.open(actor, input, headers, runtime)
  return reply.code(opened.statusCode).headers(opened.headers).send(opened.stream)
}
