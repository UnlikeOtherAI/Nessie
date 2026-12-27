import assert from 'node:assert/strict'
import type { RealtimeHub } from '../../src/routes/types.js'

/** Capture the post-commit invalidations without opening a realtime transport. */
export const projectUpdateRecorder = (organizationId: string, teamId: string) => {
  const updates: Parameters<RealtimeHub['publishWs']>[] = []
  const realtimeHub: Pick<RealtimeHub, 'publishWs'> = {
    publishWs: async (scopes, input) => {
      updates.push([scopes, input])
      return { data: input.data, event: input.event, ts: new Date().toISOString(), type: 'event' }
    },
  }
  return {
    realtimeHub,
    assertProjects: (...ids: string[]) => assert.deepEqual(updates, ids.map(id => [
      [{ kind: 'team', organizationId, teamId }],
      { event: 'directory.updated', data: { kind: 'project', id } },
    ])),
  }
}
