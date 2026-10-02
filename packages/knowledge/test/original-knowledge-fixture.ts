import { randomUUID } from 'node:crypto'

import { originalContentSuiteFixture } from '../../../api/test/original-content-suite-fixture.js'
import { bindHarnessPrismaToSession } from '../../../api/test/original-session-content-fixture.js'
import { createNativeKnowledgeProvider, type NativeKnowledgeProviderOptions } from '../src/native-provider.js'

const originalForSuite = originalContentSuiteFixture()

/** Each case keeps one original SSO person; only product rows are seeded here. */
export const originalKnowledgeFixture = async (label: string) => {
  const issuer = originalForSuite()
  const target = issuer.addOrganization()
  const subject = `${label}-${randomUUID()}`
  const session = await issuer.login(target.teams[0]!, subject, target.organizationId)
  const peerSubject = `${label}-peer-${randomUUID()}`
  issuer.state.roles.set(peerSubject, 'member')
  const peer = await issuer.login(target.teams[0]!, peerSubject, target.organizationId)
  const run = <T>(body: () => Promise<T>) => issuer.runSession(session, body)
  const runPeer = <T>(body: () => Promise<T>) => issuer.runSession(peer, body)
  const contentPrisma = issuer.prisma
  const prisma = bindHarnessPrismaToSession(contentPrisma, run)
  const peerPrisma = bindHarnessPrismaToSession(contentPrisma, runPeer)
  const organization = { id: session.claims.org }
  const user = { id: session.claims.sub }
  const otherUser = { id: peer.claims.sub }
  const team = { id: session.claims.team }
  const project = await run(() => contentPrisma.project.create({ data: {
    organizationId: organization.id, teamId: team.id, name: `${label}-${randomUUID()}`,
    members: { create: [
      { userId: user.id, role: 'owner' }, { userId: otherUser.id, role: 'member' },
    ] },
  } }))
  const provider = (options: NativeKnowledgeProviderOptions = {}) => {
    const native = createNativeKnowledgeProvider(contentPrisma, options)
    return new Proxy(native, {
      get: (target_, key) => {
        const value: unknown = Reflect.get(target_, key)
        return typeof value === 'function'
          ? (...args: unknown[]) => run(async () => await Reflect.apply(value, target_, args))
          : value
      },
    })
  }
  return { issuer, session, peer, subject, peerSubject, run, runPeer, contentPrisma, prisma, peerPrisma,
    organization, user, otherUser, team, project, provider,
    // The exclusively owned protected database parent disposes the durable
    // rows after the process. Serving teardown never deletes identity/journals.
    teardown: async () => undefined }
}

export type OriginalKnowledgeFixture = Awaited<ReturnType<typeof originalKnowledgeFixture>>
