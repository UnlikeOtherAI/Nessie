import type { ApiClient } from '@nessie/client-core'
import { AppBoardSourceAction } from '../../src/components/features/apps/AppBoardSourceAction'
import { FixtureSession, viewerId } from './FixtureSession'

const root = '/api/v1/tasks/projects'
const design = '22222222-2222-4222-8222-222222222222'
const support = '33333333-3333-4333-8333-333333333333'
const reads = { projects: 0, members: 0, boards: 0, supportMembers: 0, supportBoards: 0 }
const params = new URLSearchParams(window.location.search)
const failure = params.get('fail')

const read = (key: keyof typeof reads, data: unknown) => {
  reads[key] += 1
  if (key === failure && reads[key] === 1) throw new Error('Board picker read refused')
  return data
}

const client = {
  get: async (path: string) => {
    if (path === root) return read('projects', params.get('state') === 'empty' ? [] : [
      { id: design, name: 'Design' }, { id: support, name: 'Support' },
    ])
    if (path === `${root}/${design}/members`) return read('members', [{ userId: viewerId }])
    if (path === `${root}/${support}/members`) return read('supportMembers', [{ userId: viewerId }])
    if (path === `${root}/${design}/boards`) return read('boards', [
      { id: '44444444-4444-4444-8444-444444444444', name: 'Design backlog' },
    ])
    if (path === `${root}/${support}/boards`) return read('supportBoards', [
      { id: '55555555-5555-4555-8555-555555555555', name: 'Customer questions' },
    ])
    throw new Error(`Unexpected board picker request: ${path}`)
  },
} as unknown as ApiClient

export const BoardSourceFixture = () => (
  <FixtureSession client={client}>
    <main className="min-h-screen bg-[color:var(--bg)] p-4 text-[color:var(--tx)]">
      <AppBoardSourceAction setupSurface={{
        kind: 'project_sources', provider: 'github', label: 'Use GitHub as a project board source',
      }} />
    </main>
  </FixtureSession>
)

if (params.get('view') === 'board-source') Object.assign(window, { boardSourceReads: reads })
