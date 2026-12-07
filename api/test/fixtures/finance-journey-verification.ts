import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { UoaOrgRequestRejectedError, type PinnedFetch, type UoaAssuranceResolver } from '@nessie/runtime'
import type { createFinanceClientFixture } from '../finance-clients-fixture.js'
import type { createJourneyEmployee } from './finance-journey-payroll.js'

type Fixture = Awaited<ReturnType<typeof createFinanceClientFixture>>
type Employee = Awaited<ReturnType<typeof createJourneyEmployee>>

const denied = () => Response.json({ code: 'ACCESS_DENIED' }, { status: 403 })
const start = '/auth/action-verification/start'
const verify = '/auth/action-verification/verify'

// These codes exist solely inside the disposable exact-loopback Finance companion.
const emailCode = '179042'
const authenticatorCode = '650318'

export async function installJourneyVerification(f: Fixture, employee: Employee, repeatHuman: Fixture['human']) {
  const { identity } = employee.human
  const operator = f.state.actor.actor.actorId
  await f.prisma.integratedProduct.upsert({ where: { slug: 'nessie' }, update: {},
    create: { slug: 'nessie', name: 'Nessie', summary: 'Finance browser fixture', category: 'project_management',
      authMode: 'uoa_sso', defaultInstallState: 'native' } })
  const people = new Map([
    [f.human.identity.subject, { userId: operator, human: f.human, factor: false }],
    [identity.subject, { ...employee, factor: true }],
  ])
  for (const { userId, human } of people.values()) {
    const selected = human.identity
    await f.prisma.productAccountLink.create({ data: {
      organizationId: f.org.id, userId, productSlug: 'nessie', status: 'linked',
      uoaSub: selected.subject, uoaTokenVersion: selected.tokenVersion,
      activeOrgId: selected.organizationId, activeTeamId: selected.teamId,
    } })
  }
  const authorities = [f.human, employee.human, repeatHuman]
  const pending = new Map<string, { id: string; digest: string; expires: number; attempts: number }>()
  const fetchImpl: PinnedFetch = async (value, init) => {
    const url = new URL(String(value))
    if (init?.method !== 'POST' || url.pathname !== start && url.pathname !== verify) return denied()
    const header = new Headers(init.headers).get('x-uoa-subject-assertion')
    const payload = header?.split('.')[1]
    if (!payload) return denied()
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { sub?: string; assurance_ref?: string }
    const human = authorities.find(actor => actor.identity.subject === claims.sub
      && actor.proof.reference === claims.assurance_ref)
    const person = claims.sub ? people.get(claims.sub) : undefined
    if (!human || !person) return denied()
    human.verifyRequest(url, init)
    const key = human.identity.assuranceCredentialId
    const data = JSON.parse(String(init.body)) as {
      actionDigest?: string; description?: string; challengeId?: string; code?: string; twoFactorCode?: string
    }
    if (!data.actionDigest || !/^[0-9a-f]{64}$/.test(data.actionDigest)) return denied()
    if (url.pathname === start) {
      assert.ok(data.description)
      const challenge = { id: randomUUID(), digest: data.actionDigest, expires: Date.now() + 120_000, attempts: 0 }
      pending.set(key, challenge)
      return Response.json({ challengeId: challenge.id, expiresAt: new Date(challenge.expires).toISOString(),
        twoFactorRequired: person.factor })
    }
    const challenge = pending.get(key)
    if (!challenge || challenge.id !== data.challengeId || challenge.digest !== data.actionDigest
      || challenge.expires <= Date.now() || challenge.attempts >= 3) return denied()
    challenge.attempts++
    if (data.code !== emailCode || person.factor && data.twoFactorCode !== authenticatorCode) return denied()
    pending.delete(key)
    return Response.json({ verified: true, actionDigest: challenge.digest })
  }
  return {
    async uoaAssuranceResolver(criteria: Parameters<UoaAssuranceResolver>[0]) {
      const human = authorities.find(actor => actor.identity.subject === criteria.subject
        && actor.identity.assuranceCredentialId === criteria.assuranceCredentialId)
      if (!human) throw new UoaOrgRequestRejectedError('Unknown fixture assurance', 403)
      return human.resolver(criteria)
    },
    executorAuthorityTransport: { fetchImpl, resolveHost: async () => ['93.184.216.34'] },
  }
}
