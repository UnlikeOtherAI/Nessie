import assert from 'node:assert/strict'
import test from 'node:test'
import { complete, envelope, payload, seedPending } from './support/external-auth-completion-fixture.js'

const request = 'a36a2379-1868-4de0-b4af-c90f5284f42b'
const team = { organizationId: 'org-a', teamId: 'team-a' }
const origin = 'https://org.example'
const query = new URLSearchParams({ authorize: request, approvalOrg: team.organizationId, approvalTeam: team.teamId })
const selected = new URL('/studio/settings/security?' + query, origin).href
const resume = '/login?' + new URLSearchParams({ return: selected })
const picker = '/settings/security?' + new URLSearchParams({ authorize: request, browser: '1' })

for (const [name, prepared] of [
  ['a matching handoff', selected], ['the other team on the same host', selected.replace('/studio/', '/old/')],
  ['another program request', selected.replace(request, 'other-request')], ['no prepared handoff', null],
] as const) {
  test(`program callback resumes the selected team with ${name}`, async () => {
    const state = await seedPending({ targetTeam: team, successPath: resume, returnPath: picker })
    const result = await complete({
      callback: envelope('code', state).callback,
      browserHandoffTarget: origin + '/old/channels',
      recovery: async input => {
        assert.deepEqual(input.browserHandoff, { targetUrl: selected })
        return { ...payload(), ...(prepared ? { tenantHandoff: { url: prepared + '#nessie-handoff=fixture' } } : {}) }
      },
    })
    assert.deepEqual(result, { claimed: true, outcome: 'completed', returnPath: resume,
      ...(prepared === selected ? { tenantHandoffUrl: selected + '#nessie-handoff=fixture' } : {}) })
  })
}

test('a lost or mismatched program destination returns to the picker without exchanging', async () => {
  for (const successPath of [undefined, resume.replace('team-a', 'team-b')]) {
    const state = await seedPending({ targetTeam: team, successPath, returnPath: picker })
    let exchanges = 0
    const result = await complete({ callback: envelope('code', state).callback,
      recovery: async () => { exchanges++; return payload() } })
    assert.equal(exchanges, 0)
    assert.equal(result.outcome, 'failed')
    assert.equal(result.returnPath, picker)
  }
})
