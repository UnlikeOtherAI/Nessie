import { createMailFixtures } from '../connected-mail/fixtures.mjs'
import { createCrmFixture } from '../crm-records/fixtures.mjs'

/** Existing HTTP-boundary fixtures around actual mailbox and CRM publishers. */
export const createMailCrmHeaderFixture = ({
  family, scope = 'personal', directory = 'businesses', provider = 'deepcrm', object = false,
} = {}) => {
  if (!['mail', 'crm'].includes(family)) throw new Error('Expected mail or crm fixture family')
  if (!['personal', 'shared'].includes(scope)) throw new Error('Expected personal or shared mailbox scope')
  if (!['businesses', 'locations'].includes(directory)) throw new Error('Expected businesses or locations directory')
  const fixture = family === 'mail' ? createMailFixtures() : createCrmFixture(provider)
  return {
    ...fixture,
    path: family === 'mail' ? (scope === 'shared' ? '/mail/mailbox/mailbox-1' : '/mail/gmail/gmail-1')
      : object ? `/comms/objects/${provider}/${fixture.ids.team}/${provider === 'hubspot' ? '0-3' : 'obj-location'}`
        : `/comms/${directory}`,
    // Older mail/CRM fixtures deliberately quieted activity WebSockets in the
    // browser. The native harness keeps the real WebSocket with an idle ack.
    connect: socket => socket.onMessage(() => socket.send(JSON.stringify({
      type: 'subscribed', scopes: [], snapshot: { agents: [] },
    }))),
  }
}
