import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'

/** Real local admission: explicit unbound principals and current product membership are required. */
export const createLocalHumanAuthorityFixture = (prisma: PrismaClient) => {
  const humanAuthority = createUoaHumanAdmission(prisma, { uoaConfigured: false })
  const prepare = async (source: AuthorizedActionContext) => {
    assert.equal(source.actionContext.uoaIdentity, undefined, 'local fixtures cannot invent a UOA identity')
    const prepared = await prepareActorHumanAuthority(humanAuthority, source, { fresh: true })
    assert.equal(prepared.decision.status, 'allowed', 'the fixture must establish real current local membership')
    assert.ok(prepared.actorContext)
    return prepared.actorContext
  }
  return { humanAuthority, prepare, personDisplays: createLivePersonDisplayResolver(),
    install: (app: FastifyInstance, source: () => AuthorizedActionContext) => {
      let actor: AuthorizedActionContext | undefined
      app.addHook('preHandler', async () => { actor = await prepare(source()) })
      return () => { assert.ok(actor, 'request admission precedes route handlers'); return actor }
    },
  }
}
