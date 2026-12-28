import { DeepTestApiError, UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import { CODE_REVIEW_INPUTS, type AuthorizedActionContext, type CodeReviewInput, type CodeReviewOperation } from '@nessie/schemas'
import { z } from 'zod'

import { DeepTestServiceError, type DeepTestServiceDeps } from './deeptest-access.js'
import { findingPath } from './deeptest-finding-ticket.js'
import { addSecurityProjectMember, getFindingDetail, removeSecurityProjectMember } from './deeptest-findings.js'
import { ignoreFindings, importFindings } from './deeptest-import.js'
import { listReviewInference } from './deeptest-inference.js'
import { createSecurityProject, listOrdinaryReviewedProjects, listSecurityProjects } from './deeptest-projects.js'
import { controlProjectReview, readProjectReport, requestProjectReport } from './deeptest-reports.js'
import { getReviewProjectDetail } from './deeptest-review-detail.js'
import { setReviewRepository, startProjectReview } from './deeptest-start.js'

/**
 * Code reviews by DeepTest for a program: everything the review pages do except what is only the person's
 * own, namely proving who they are, signing the organisation's agreement and typing a repository's access
 * token. The paired MCP server and Nessie's own agents both come through here, as the person they act for.
 */
export type CodeReviewCall = { actor: AuthorizedActionContext; requestId: string; service: DeepTestServiceDeps }

type Operations = {
  [Operation in CodeReviewOperation]: (call: CodeReviewCall, input: CodeReviewInput<Operation>) => Promise<unknown>
}

/** How much of a report one answer holds. */
const REPORT_PAGE = 20_000
/** A program waits for one answer: batches are made for this long, and the rest is asked for again. */
const IMPORT_FOR_MS = 8_000

/** How much of the code behind a finding one answer holds: a serious one can rest on dozens of excerpts. */
const EVIDENCE_LIMIT = 8_000

type Excerpts = Awaited<ReturnType<typeof getFindingDetail>>['finding']['evidence']

/** The code as text, the first excerpts in full and the rest by place. The page keeps it line by line to draw it. */
const evidenceForProgram = (excerpts: Excerpts) => {
  const evidence: { code: string; verified: boolean; where: string }[] = []
  const moreEvidence: string[] = []
  let left = EVIDENCE_LIMIT
  for (const { lines, path, startLine, verified } of excerpts) {
    const where = lines.length > 1 ? `${path}:${startLine}-${startLine + lines.length - 1}` : `${path}:${startLine}`
    const code = lines.join('\n')
    if (code.length > left && evidence.length > 0) { moreEvidence.push(where); continue }
    evidence.push({ code: code.slice(0, left), verified, where })
    left -= Math.min(code.length, left)
  }
  return { evidence, moreEvidence }
}

const reviewPath = (project: { id: string; security: boolean }): string =>
  project.security ? `/projects/security/${project.id}` : `/projects/${project.id}/architecture`

/** The Authenticator would not say, or could not, whether this person may see security projects. */
const identityRefusal = (error: unknown) => {
  if (error instanceof UoaOrgRequestRejectedError) {
    return {
      code: 'SECURITY_IDENTITY_UNCONFIRMED', retryable: false,
      error: 'UnlikeOtherAI Authenticator did not confirm this person’s identity check for this connection, so security '
        + 'projects cannot be opened through it. The person can open them in Nessie. Ordinary projects are not affected.',
    }
  }
  if (error instanceof UoaOrgRequestUnavailableError) {
    return {
      code: 'SECURITY_IDENTITY_UNAVAILABLE', retryable: true,
      error: 'UnlikeOtherAI Authenticator is not answering, so security projects cannot be opened right now. '
        + 'Ordinary projects are not affected.',
    }
  }
  return null
}

const OPERATIONS: Operations = {
  project_list: async ({ actor, requestId, service }) => {
    const securityProjects = listSecurityProjects(service, actor, requestId).catch((error: unknown) => {
      const securityUnavailable = identityRefusal(error)
      if (!securityUnavailable) throw error
      return { projects: [], securityUnavailable }
    })
    const [ordinary, { projects, ...security }] = await Promise.all([
      listOrdinaryReviewedProjects(service, actor), securityProjects,
    ])
    return { ordinary, security: projects, ...security }
  },

  get: async ({ actor, requestId, service }, input) => {
    const [{ findings, coverage, ...detail }, inference] = await Promise.all([
      getReviewProjectDetail(service, actor, requestId, input.projectId, input.reviewId),
      listReviewInference(service, actor, requestId),
    ])
    const decisions = { new: 0, ticket: 0, ignored: 0 }
    for (const finding of findings) decisions[finding.decision] += 1
    return {
      ...detail,
      // A page's own live connection, of no use to a program that asks again.
      liveWsPath: undefined,
      decisions,
      checked: coverage && {
        files: coverage.files,
        limits: coverage.limits,
        rulesWithProblems: coverage.rules.filter((rule) => rule.problems > 0),
      },
      inference: inference.options,
      path: reviewPath(detail.project),
    }
  },

  finding_list: async ({ actor, requestId, service }, input) => {
    const { projectId, reviewId } = input
    const { findings, project } = await getReviewProjectDetail(service, actor, requestId, projectId, reviewId)
    const matching = findings.filter((finding) =>
      (!input.severities || input.severities.includes(finding.severity))
      && (!input.decision || finding.decision === input.decision)
      && (!input.track || finding.track === input.track)
      && (!input.rule || finding.rule?.key === input.rule)
      && (!input.area || finding.area === input.area))
    const page = matching.slice(input.offset, input.offset + input.limit)
    const next = input.offset + page.length
    return {
      total: matching.length,
      nextOffset: next < matching.length ? next : null,
      findings: page.map(({ jobId: _job, ...finding }) => finding),
      path: reviewPath(project),
    }
  },

  finding_get: async ({ actor, requestId, service }, { findingId, projectId }) => {
    const result = await getFindingDetail(service, actor, requestId, projectId, findingId)
    return {
      ...result, finding: { ...result.finding, ...evidenceForProgram(result.finding.evidence) },
      path: findingPath({ id: projectId, isSecurityProject: result.security }, findingId),
    }
  },

  report_get: async ({ actor, requestId, service }, { offset, projectId, reportId, reviewId }) => {
    const report = await readProjectReport(service, actor, requestId, projectId, reportId, 'content', reviewId)
    if (!/^(text\/|application\/json)/.test(report.contentType)) {
      return { code: 'REPORT_NOT_TEXT', error: 'This report is a file to download. The person can open it on the review page.' }
    }
    const text = report.body.toString('utf8')
    const next = offset + REPORT_PAGE
    return {
      contentType: report.contentType, text: text.slice(offset, next), length: text.length,
      nextOffset: next < text.length ? next : null,
    }
  },

  start: ({ actor, requestId, service }, { projectId, ...input }) =>
    startProjectReview(service, actor, requestId, projectId, input),

  control: async ({ actor, requestId, service }, { command, projectId, ...input }) =>
    ({ review: await controlProjectReview(service, actor, requestId, projectId, { ...input, action: command }) }),

  repository_set: ({ actor, requestId, service }, { projectId, removeToken, ...input }) =>
    setReviewRepository(service, actor, requestId, projectId, { ...input, ...(removeToken ? { token: null } : {}) }),

  findings_import: async ({ actor, requestId, service }, { projectId, ...input }) => {
    const until = Date.now() + IMPORT_FOR_MS
    const first = await importFindings(service, actor, requestId, projectId, input)
    const epics = new Map(first.epics.map((epic) => [epic.taskId, epic]))
    const tickets = [...first.tickets]
    let last = first
    while (last.remaining > 0 && Date.now() < until) {
      const batch = await importFindings(service, actor, requestId, projectId, input)
      // Somebody else is making the same tickets: what is left is for the next call.
      if (batch.remaining >= last.remaining) break
      last = batch
      tickets.push(...batch.tickets)
      for (const epic of batch.epics) epics.set(epic.taskId, epic)
    }
    const { boardPath, remaining } = last
    return { boardPath, epics: [...epics.values()], made: tickets.length, remaining, tickets }
  },

  findings_ignore: ({ actor, requestId, service }, { projectId, ...input }) =>
    ignoreFindings(service, actor, requestId, projectId, input),

  report_request: async ({ actor, requestId, service }, { projectId, ...input }) =>
    ({ reports: await requestProjectReport(service, actor, requestId, projectId, input) }),

  security_project_create: ({ actor, requestId, service }, input) =>
    createSecurityProject(service, actor, requestId, input),

  member_set: ({ actor, requestId, service }, input) =>
    (input.member ? addSecurityProjectMember : removeSecurityProjectMember)(
      service, actor, requestId, input.projectId, input.userId),
}

/** Runs one operation. A refusal is an answer the program can act on; only a fault of ours is thrown. */
export const runCodeReviewOperation = async <Operation extends CodeReviewOperation>(
  call: CodeReviewCall, operation: Operation, input: Record<string, unknown>,
): Promise<unknown> => {
  try {
    const parsed = z.object(CODE_REVIEW_INPUTS[operation]).parse(input) as CodeReviewInput<Operation>
    return await OPERATIONS[operation](call, parsed)
  } catch (error) {
    if (error instanceof DeepTestServiceError) {
      return { code: error.code, error: error.message, retryable: error.statusCode >= 500 }
    }
    if (error instanceof DeepTestApiError) {
      return { code: `DEEPTEST_${error.upstreamCode.toUpperCase()}`, error: error.message, retryable: error.statusCode >= 500 }
    }
    const refusal = identityRefusal(error)
    if (refusal) return refusal
    throw error
  }
}
