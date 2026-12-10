import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type Axes = readonly [entry: string, transport: string, principalMode: string, operation: string,
  stage: string, audience: string]
type Subject = { actor: string; agent: string; team: string; resource: string; fixtureRevision: string;
  deniedActor?: string; deniedResource?: string }

/** The fixture writes its plan before the first request. Each subsequent record is append-only. */
export function planProducerCase(axes: Axes, subject: Subject, expectation: {
  allow: string; deny: string; marker?: string; partial?: string
  pairedRead?: { allow: { api: string; agent: string }; deny: { api: string; agent: string } }
}) {
  const [entry, transport, principalMode, operation, stage, audience] = axes
  const dir = process.env.NESSIE_PRODUCER_EVIDENCE
  const attempts = () => ({ api: randomUUID(), agent: randomUUID() })
  const expectedDigest = expectation.marker && createHash('sha256').update(expectation.marker).digest('hex')
  const arm = (state: 'allow' | 'deny') => {
    const target = state === 'deny' ? subject.deniedResource ?? subject.resource : subject.resource
    return { state, apiActor: state === 'deny' ? subject.deniedActor ?? subject.actor : subject.actor,
      agent: subject.agent, targets: { api: target, agent: target }, grantRevision: expectation[state],
      attempts: attempts(),
      ...(expectation.pairedRead && expectedDigest ? {
        principal: subject.actor, starts: 0, expectedDigest: state === 'allow' ? expectedDigest : undefined,
        signals: expectation.pairedRead[state],
      } : {}) }
  }
  const plan = { entry, transport, principalMode, operation, stage, audience, ...subject,
    taskScope: subject.resource, allow: arm('allow'), deny: arm('deny'),
    expectedDigest,
    partial: expectation.partial }
  const folder = dir && join(dir, entry + '-' + operation + '-' + randomUUID())
  function save(name: string, value: unknown) {
    if (folder) writeFileSync(join(folder, name + '.json'), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
  }
  if (folder) {
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
    if (git('status', '--porcelain', '--untracked-files=normal')) throw new Error('Commit the tested candidate first')
    mkdirSync(folder, { recursive: true })
    const build = git('rev-parse', 'HEAD')
    save('plan', { build, sourceRevision: build, preparedAt: new Date().toISOString(), observers: {}, cases: [plan] })
  }
  return (state: 'allow' | 'deny', side: 'api' | 'agent', decision: unknown, effect: unknown) => {
    const attempt = plan[state].attempts[side]
    save(state + '-' + side + '-decision', { attempt, observedAt: new Date().toISOString(), decision })
    save(state + '-' + side + '-effect', { attempt, observedAt: new Date().toISOString(), effect })
  }
}
