import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { listAgentListings } from '../src/agent-store/catalogue/list.js'
import { agentStoreTestDeps, createPublishedListing, dbTest, withPublisher } from './agent-store-db-fixture.js'

dbTest('agent store search ranks by any-word coverage inside the team boundary', async (t) => {
  await withPublisher('search-coverage', async (prisma, seed) => {
    const { cleanup } = agentStoreTestDeps(prisma)
    try {
      const token = `hl${randomUUID().slice(0, 8)}`
      const publish = async (name: string, summary: string, audience: 'team' | 'global' = 'team', teamId = seed.teamA.id) => {
        const created = await createPublishedListing(prisma, {
          audience, createdByUserId: seed.owner.id, name: `${name} ${token}`, organizationId: seed.organization.id, teamId,
        })
        await prisma.agentListing.update({ where: { id: created.listing.id }, data: { summary } })
        return created.listing.id
      }

      const full = await publish('Harbor Lantern', `Readiness recovery brief ${token}`)
      const bait = await publish('Harbor Lantern', `harbor lantern harbor lantern harbor lantern ${token}`)
      const partial = await publish('Harbor Lantern readiness', `Launch notes ${token}`)
      const odd = await publish('Quarterly invoices', `Nothing here ${token}`)
      const czech = await publish('Přístav Lucerna připravenost obnova', `Poznámky ${token}`)
      await publish('Harbor Lantern readiness recovery brief', `foreign ${token}`, 'team', seed.teamB.id)
      await prisma.agentListing.create({
        data: {
          audience: null, category: 'support', createdByUserId: seed.owner.id, description: '',
          name: `Harbor Lantern readiness recovery brief draft ${token}`, organizationId: seed.organization.id,
          role: '', slug: `draft-${token}`, status: 'draft', summary: '', teamId: seed.teamA.id,
        },
      })

      const viewer = seed.actor(seed.colleague.id, 'member', seed.teamA.id)
      const mine = new Set([full, bait, partial, odd, czech])
      const ask = async (words: string, withToken = true) => {
        const query = withToken ? `${words} ${token}` : words
        const found = await listAgentListings(prisma, viewer, { audience: 'all', query })
        return found.listings.map((listing) => listing.id).filter((id) => mine.has(id))
      }

      await t.test('X4: the four-word listing leads the two- and three-word ones, without the sibling team or draft', async () => {
        const all = await listAgentListings(prisma, viewer, {
          audience: 'all', query: `Harbor Lantern readiness recovery brief ${token}`,
        })
        assert.equal(all.listings.length, 5, 'the sibling-team and draft listings never enter the result')
        assert.deepEqual(await ask('Harbor Lantern readiness recovery brief'), [full, partial, bait, czech, odd])
      })

      await t.test('a one-word query is unchanged', async () => {
        assert.deepEqual(await ask('Quarterly', false), [odd])
      })

      await t.test('Czech, misspelt and slang queries answer on the words they match', async () => {
        assert.deepEqual(await ask('přístav obnova nonsenseword', false), [czech])
        assert.deepEqual(new Set(await ask('Harbor Lanturn readyness', false)), new Set([full, partial, bait]))
        assert.equal((await ask('yo pls find the harbor brief thing lol', false))[0], full)
      })
    } finally {
      await cleanup()
    }
  })
})
