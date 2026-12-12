import assert from 'node:assert/strict'
import test from 'node:test'
import { readTeamPickerModel } from './native-team-picker-model'
import type { TeamPicker } from '../../modules/nessie-chat/catalogue.generated'

const model: TeamPicker = {
  title: 'Teams', closeLabel: 'Close', loading: false, busy: false, emptyLabel: 'No teams',
  invitationsTitle: 'Invitations', acceptLabel: 'Accept', declineLabel: 'Decline', acceptingLabel: 'Accepting…',
  teams: [
    { id: 'account-a/team', title: 'Product', selected: true, busy: false, detail: 'Studio' },
    { id: 'account-b/team', title: 'Product', selected: false, busy: false, detail: 'Another account' },
  ],
  invitations: [{ id: 'invite/example', title: 'Billing', selected: false, busy: false }],
  addLabel: 'Add a team',
}

test('native picker preserves ordered web team and invitation rows including duplicate team names', () => {
  assert.deepEqual(readTeamPickerModel(model), model)
  const olderSnapshot = { ...model, declineLabel: undefined }
  assert.deepEqual(readTeamPickerModel(olderSnapshot), olderSnapshot)
})

test('native picker rejects malformed rows and non-text labels before rendering', () => {
  assert.equal(readTeamPickerModel({ ...model, teams: [null] }), null)
  assert.equal(readTeamPickerModel({ ...model, invitations: [{ ...model.invitations[0], title: [] }] }), null)
  assert.equal(readTeamPickerModel({ ...model, error: { message: 'Failed' } }), null)
  assert.equal(readTeamPickerModel({ ...model, declineLabel: 42 }), null)
  assert.equal(readTeamPickerModel({ ...model, busy: 'false' }), null)
})
