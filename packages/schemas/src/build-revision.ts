import { z } from 'zod'
export const DevBuildId = z.string().regex(/^job_[0-9a-f]{32}$/)

export const BellaDigest = z.string().regex(/^[a-f0-9]{64}$/)
const commit = z.string().regex(/^[a-f0-9]{40}$/)
const uuid = z.string().uuid()
const worker = z.string().regex(/^mch_[a-f0-9]{32}$/)
const principal = z.string().regex(/^prn_[a-f0-9]{32}$/)
const attempt = z.string().regex(/^att_[a-f0-9]{32}$/)
const project = z.string().regex(/^prj_[a-f0-9]{32}$/)
const checkId = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
const version = z.number().int().nonnegative().safe()

export const BellaTrustedCheck = z.object({
  id: checkId, project: project, principalId: principal, workerIds: z.array(worker).min(1).max(32),
  specDigest: BellaDigest,
  repository: z.object({
    provider: z.enum(['github', 'forgejo']),
    host: z.string().regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/),
    name: z.string().regex(/^[\w.-]+\/[\w.-]+$/).refine(name => !name.split('/').some(part => part === '.' || part === '..')),
    id: z.string().regex(/^[1-9]\d{0,18}$/),
    readerTokenFile: z.string().startsWith('/'),
  }).strict().refine(repo => repo.provider !== 'github' || repo.host === 'github.com'),
}).strict()

// Only a deployment operator who has verified the export and resolved inputs
// may add this binding. Nothing in a job label, Git metadata or run can add it.
export const BellaRevisionBinding = z.object({
  jobId: DevBuildId, buildKey: BellaDigest, project: project, principalId: principal, snapshotId: BellaDigest,
  taskId: uuid, writerId: uuid, workId: uuid, generation: version, assignmentRevision: version,
  repositoryId: z.string().min(1).max(100), head: commit, role: z.enum(['implementer', 'verifier']),
  checkId: checkId.optional(), wakeAgentId: uuid.optional(),
}).strict().refine(row => row.role === 'verifier' ? !!row.checkId : !row.checkId)

export const DevBuildVerdict = z.enum(['pending', 'verified', 'failed', 'historical', 'missing'])

export const DevBuildRevision = z.object({
  taskId: uuid, head: commit, role: z.enum(['implementer', 'verifier']),
  status: DevBuildVerdict.optional(),
  snapshotId: BellaDigest, checkId: checkId.optional(),
  artifacts: z.array(z.object({ digest: BellaDigest, size: version,
    kind: z.enum(['artifact', 'test_report']) }).strict()).max(16).optional(),
}).strict()

export const BellaArtifact = z.object({
  job_id: DevBuildId, attempt_id: attempt, snapshot_id: BellaDigest,
  digest: BellaDigest, size: version, kind: z.enum(['artifact', 'test_report']),
})
