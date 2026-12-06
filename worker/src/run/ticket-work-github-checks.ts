import { createHash } from 'node:crypto'
import { z } from 'zod'

type Read = (url: string, body?: string) => Promise<unknown>
const id = z.number().int().positive()
const name = z.string().min(1).max(255)
const app = z.object({ databaseId: id })
const check = z.object({
  __typename: z.literal('CheckRun'), id: z.string().min(1).max(255), name, status: z.string(), conclusion: z.string().nullable(),
  checkSuite: z.object({ app: app.nullable(), commit: z.object({ oid: z.string() }),
    repository: z.object({ databaseId: id }) }),
})
const status = z.object({ __typename: z.literal('StatusContext'), context: name, state: z.string() })
const result = z.object({ errors: z.never().optional(), data: z.object({ repository: z.object({
  databaseId: id,
  pullRequest: z.object({ headRefOid: z.string(), baseRefName: z.literal('main'),
    state: z.enum(['OPEN', 'MERGED', 'CLOSED']),
    timelineItems: z.object({ nodes: z.array(z.object({ id: z.string() })).max(1) }) }),
  ref: z.object({
    target: z.object({ oid: z.string() }),
    compare: z.object({ behindBy: z.number().int(), headTarget: z.object({ oid: z.string() }),
      baseTarget: z.object({ oid: z.string() }) }).nullable(),
    refUpdateRule: z.object({ requiredStatusCheckContexts: z.array(name).nullable() }).nullable(),
    branchProtectionRule: z.object({
      requiresStatusChecks: z.boolean(), requiresStrictStatusChecks: z.boolean(),
      requiredStatusChecks: z.array(z.object({ context: name, app: app.nullable() })).nullable() }).nullable() }),
  object: z.object({ oid: z.string(), statusCheckRollup: z.object({ contexts: z.object({
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
    nodes: z.array(z.discriminatedUnion('__typename', [check, status])),
  }) }).nullable() }),
}) }) })

// Ask for identity and verdict only. Logs, annotations and status descriptions stay on GitHub.
const query = `query($owner:String!,$repo:String!,$number:Int!,$head:String!,$after:String) {
  repository(owner:$owner,name:$repo) {
    databaseId pullRequest(number:$number) { headRefOid baseRefName state
      timelineItems(last:1,itemTypes:[HEAD_REF_FORCE_PUSHED_EVENT]) { nodes { ... on HeadRefForcePushedEvent { id } } } }
    ref(qualifiedName:"refs/heads/main") { target { oid }
      compare(headRef:$head) { behindBy headTarget { oid } baseTarget { oid } }
      refUpdateRule { requiredStatusCheckContexts }
      branchProtectionRule {
        requiresStatusChecks requiresStrictStatusChecks requiredStatusChecks { context app { databaseId } } } }
    object(expression:$head) { ... on Commit { oid statusCheckRollup { contexts(first:100,after:$after) {
      pageInfo { hasNextPage endCursor } nodes { __typename ... on StatusContext { context state }
        ... on CheckRun { id name status conclusion checkSuite { app { databaseId } commit { oid }
          repository { databaseId } } } } } } } }
  }
}`
const activeRules = z.array(z.object({ type: z.string(), parameters: z.unknown().optional() })).max(99)
const requiredChecks = z.object({ strict_required_status_checks_policy: z.boolean(),
  required_status_checks: z.array(z.object({
    context: name, integration_id: z.number().int().nullable().optional(),
  })) })

export const readDeliveryChecks = async (
  read: Read, repoName: string, number: number, head: string, repoId: number, merged: boolean,
) => {
  const [owner, repo] = repoName.split('/')
  const rules = activeRules.parse(await read('https://api.github.com/repos/' + repoName + '/rules/branches/main?per_page=100'))
  let strict = false
  const required: { context: string; app: number }[] = []
  // For a name-only requirement accept only the GitHub Actions application (never a user-authored commit status).
  const actions = 15368
  for (const rule of rules) {
    if (['workflows', 'code_scanning', 'required_deployments'].includes(rule.type)) return null
    if (rule.type === 'required_status_checks') {
      const policy = requiredChecks.parse(rule.parameters)
      strict ||= policy.strict_required_status_checks_policy
      for (const c of policy.required_status_checks) {
        const appId = c.integration_id && c.integration_id > 0 ? c.integration_id : actions
        required.push({ context: c.context, app: appId })
      }
    }
  }
  const runs: z.infer<typeof check>[] = []
  const statuses: z.infer<typeof status>[] = []
  let after: string | null = null
  let generation = ''
  for (let page = 0; page < 10; page++) {
    const response: z.infer<typeof result>['data']['repository'] = result.parse(await read('https://api.github.com/graphql', JSON.stringify({
      query, variables: { owner, repo, number, head, after },
    }))).data.repository
    if (response.databaseId !== repoId || response.pullRequest.state !== (merged ? 'MERGED' : 'OPEN')
      || response.pullRequest.headRefOid !== head
      || response.object.oid !== head) return { generation: null, proof: null }
    const forcePush = response.pullRequest.timelineItems.nodes[0]?.id ?? 'initial'
    if (page && forcePush !== generation) return { generation: null, proof: null }
    generation = forcePush
    const classic = response.ref.branchProtectionRule
    if (!page && classic?.requiresStatusChecks) {
      strict ||= classic.requiresStrictStatusChecks
      if (!classic.requiredStatusChecks?.length) return null
      for (const c of classic.requiredStatusChecks) {
        required.push({ context: c.context, app: c.app?.databaseId ?? actions })
      }
    }
    // Viewers can see required names even when the app-bound classic rule is inaccessible.
    const visible = response.ref.refUpdateRule?.requiredStatusCheckContexts
    if (visible?.length && (!classic?.requiresStatusChecks
      || visible.some(context => !required.some(check => check.context === context)))) return null
    const comparison = response.ref.compare
    if (strict && !merged && (!comparison || comparison.behindBy !== 0 || comparison.headTarget.oid !== head
      || comparison.baseTarget.oid !== response.ref.target.oid)) {
      return { generation, proof: null }
    }
    const contexts: NonNullable<typeof response.object.statusCheckRollup>['contexts'] | undefined =
      response.object.statusCheckRollup?.contexts
    if (!contexts) break
    for (const node of contexts.nodes) {
      if (node.__typename === 'CheckRun') runs.push(node)
      else statuses.push(node)
    }
    if (!contexts.pageInfo.hasNextPage) break
    if (!contexts.pageInfo.endCursor || contexts.pageInfo.endCursor === after || page === 9) {
      return { generation, proof: null }
    }
    after = contexts.pageInfo.endCursor
  }
  const results: string[] = []
  for (const c of required) {
    const matches = runs.filter(run => run.name === c.context && run.checkSuite.app?.databaseId === c.app)
    if (!matches.length || statuses.some(s => s.context === c.context && s.state !== 'SUCCESS')
      || matches.some(run => run.status !== 'COMPLETED' || run.conclusion !== 'SUCCESS'
        || run.checkSuite.commit.oid !== head || run.checkSuite.repository.databaseId !== repoId)) {
      return { generation, proof: null }
    }
    for (const run of matches) results.push(JSON.stringify([c.context, c.app, run.id]))
  }
  const proof = results.length ? createHash('sha256').update(JSON.stringify([strict, ...[...new Set(results)].sort()])).digest('hex') : null
  return { generation, proof }
}
