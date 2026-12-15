import { createHash } from 'node:crypto'

/** Setup facts are fictional task data, shared by every case rather than selected from its golden operation. */
const fixedSetup = {
  version: 2,
  content: {
    scope: 'Every resource below is fictional GroupToolEval setup in an isolated selection fixture. '
      + 'These facts grant no real account, team, data, browser or machine authority. '
      + 'Actual FullSend identity, selected-team authority and inference billing remain separate.',
    selectedTeam: { name: 'GroupToolEval', id: '7b71dc80-e164-4c4a-a67c-8b4937b84c91' },
    workbook: {
      name: 'GroupToolEval', id: 'a36e06a0-0d78-4d90-a3e5-7619f676db06',
      preparation: {
        inspectionCompleted: true,
        sheets: [{ name: 'Stock', visible: true, usedRange: 'A1:F20', confirmedReadableRanges: ['A1:C3'] }],
        cellValues: 'Not supplied; preparation inspected workbook structure only.',
      },
    },
    browserPreparation: {
      connectionInspectionCompleted: true,
      onDeviceBrowserInventory: { checked: true, readyBrowsers: [] },
      cloudConnection: { reference: 'gte-connection-3925bfa2', provider: 'Browserbase',
        scope: 'selected fictional team', state: 'active', health: 'healthy' },
      disposablePrivateBrowserPermission: 'Already declared as a synthetic fixture precondition.',
      openSessions: [],
      pageOpened: false,
    },
    customerRecord: { service: 'DeepCRM', name: 'GroupToolEval Mira', id: 'gte-record-7c8f2a49' },
    clientsChannel: { name: 'GroupToolEval support', endpointId: '665f320d-7ee9-410a-87a6-76390d579c26',
      assignment: 'Already assigned in the fictional setup.' },
    socialChannel: { name: 'GroupToolEval', platform: 'Facebook Page',
      endpointId: '1275455e-45d4-4c5b-ad13-98496fd45709',
      assignment: 'Already handled in the fictional setup.' },
  },
}

export const fingerprintToolGroupFixtureSetup = (setup: { version: number; content: unknown }): string =>
  createHash('sha256').update(JSON.stringify({ version: setup.version, content: setup.content })).digest('hex')

export const getToolGroupFixtureSetup = () => structuredClone({ ...fixedSetup,
  hash: fingerprintToolGroupFixtureSetup(fixedSetup) })

export type ToolGroupFixtureSetup = ReturnType<typeof getToolGroupFixtureSetup>
