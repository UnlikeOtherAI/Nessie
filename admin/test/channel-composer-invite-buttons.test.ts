import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { catalogText } from './support/localization-assertions.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('pending agent invite actions use the shared button shape', () => {
  const composer = readSource('../src/components/features/channels/ChannelComposer.tsx')

  assert.match(composer, /agent\.canBind &&/)
  assert.match(composer, /askAdminToAddAgent/)
  assert.match(composer, /t\('composer\.inviteAndReply'/)
  assert.match(composer, /channel: agent\.channelLabel/)
  assert.match(
    composer,
    /className="admin-button admin-button-secondary"[\s\S]*?t\('composer\.dismiss'\)/,
  )
  assert.equal(catalogText('channels', 'composer.inviteAndReply'), 'Add to #{{channel}} & reply')
  assert.equal(catalogText('channels', 'composer.dismiss'), 'Dismiss')
})
