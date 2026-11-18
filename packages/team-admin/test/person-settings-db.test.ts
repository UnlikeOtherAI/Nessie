import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { FORM_OF_ADDRESS_SETTING_KEY, PERSON_COLOUR_SETTING_KEY } from '@nessie/schemas'

import { readFormOfAddress, readPersonColours } from '../src/person-settings.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * A person's colour and form of address are theirs alone: each reader takes
 * the person's own row in the organisation asked about and nothing an
 * administrator could have written around the writers' guard.
 */
dbTest('a person\'s colour and form of address are read from their own row, in one organisation', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `person-settings-${randomUUID()}` } })
  const otherOrg = await prisma.organization.create({ data: { name: `person-settings-other-${randomUUID()}` } })
  const people = await Promise.all(['mum', 'tom', 'ella', 'gran'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${randomUUID()}@test.local` } })))
  const [mum, tom, ella, gran] = people.map((person) => person.id) as [string, string, string, string]
  try {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Home' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Home' } })
    const row = (data: { key: string; organizationId?: string; scope: 'organization' | 'team' | 'user';
      userId?: string; teamId?: string; value: string | null }) =>
      prisma.scopedSetting.create({ data: { organizationId: data.organizationId ?? org.id, scope: data.scope,
        userId: data.userId ?? null, teamId: data.teamId ?? null, key: data.key,
        value: data.value ?? undefined, updatedByUserId: mum } })

    await row({ key: PERSON_COLOUR_SETTING_KEY, scope: 'user', userId: mum, value: 'violet' })
    await row({ key: PERSON_COLOUR_SETTING_KEY, scope: 'user', userId: tom, value: 'orange' })
    await row({ key: PERSON_COLOUR_SETTING_KEY, scope: 'user', userId: ella, value: 'magenta' })
    await row({ key: PERSON_COLOUR_SETTING_KEY, scope: 'user', userId: gran, organizationId: otherOrg.id, value: 'sun' })
    // Rows only a write around the guard could make: never read as anybody's choice.
    await row({ key: PERSON_COLOUR_SETTING_KEY, scope: 'organization', value: 'blue' })
    await row({ key: PERSON_COLOUR_SETTING_KEY, scope: 'team', teamId: team.id, value: 'green' })

    const colours = await readPersonColours(prisma, { organizationId: org.id, userIds: [mum, tom, ella, gran, tom] })
    assert.deepEqual(Object.fromEntries(colours), { [mum]: 'violet', [tom]: 'orange' },
      'a colour that does not parse is none; another organisation\'s and a team or organisation row are nobody\'s')
    assert.deepEqual([...(await readPersonColours(prisma, { organizationId: org.id, userIds: [] }))], [])

    await row({ key: FORM_OF_ADDRESS_SETTING_KEY, scope: 'user', userId: tom, value: 'Tommy' })
    await row({ key: FORM_OF_ADDRESS_SETTING_KEY, scope: 'user', userId: mum, value: 'Paní Nováková' })
    await row({ key: FORM_OF_ADDRESS_SETTING_KEY, scope: 'user', userId: gran, organizationId: otherOrg.id, value: 'Granny' })
    await row({ key: FORM_OF_ADDRESS_SETTING_KEY, scope: 'organization', value: 'Kid' })
    await row({ key: FORM_OF_ADDRESS_SETTING_KEY, scope: 'user', userId: ella, value: null })
    assert.equal(await readFormOfAddress(prisma, { organizationId: org.id, userId: tom }), 'Tommy')
    assert.equal(await readFormOfAddress(prisma, { organizationId: org.id, userId: mum }), 'Paní Nováková')
    assert.equal(await readFormOfAddress(prisma, { organizationId: org.id, userId: gran }), null,
      'another organisation\'s form of address is not this one\'s, and an organisation row is nobody\'s')
    assert.equal(await readFormOfAddress(prisma, { organizationId: org.id, userId: ella }), null, 'a cleared row is none')
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.organization.delete({ where: { id: otherOrg.id } })
    await prisma.user.deleteMany({ where: { id: { in: people.map((person) => person.id) } } })
    await prisma.$disconnect()
  }
})
