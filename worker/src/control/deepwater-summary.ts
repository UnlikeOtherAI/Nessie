import { prepareDeepWaterSource } from './deepwater-source-authority.js'
import { Readable } from 'node:stream'

import {
  readDeepWaterBriefRun,
  recordDeepWaterSummaryFile,
  recordDeepWaterSummaryCaptureFailure,
  recordDeepWaterSummaryPage,
  type DeepWaterBriefRun,
} from '@nessie/runtime'
import { LedgerResearchReportSchema, deepWaterArtifactFileName } from '@nessie/schemas'

import {
  DEEP_WATER_REPORT_TIMEOUT_MS,
  callDeepWaterLedgerTool,
  isTransientLedgerRefusal,
  deepWaterSystemAttribution,
} from '../run/deepwater-ledger-call.js'
import { runDeepWaterTransaction } from './deepwater-announce.js'
import { blockDeepWaterDeliveryAttempt, type DeepWaterDeliveryDeps } from './deepwater-delivery.js'
import {
  deepWaterDeliveryAttribution,
  ensureDeepWaterReportPage,
  resolveDeepWaterReportDestination,
} from './deepwater-report-import.js'

const captureRefusal = async (
  deps: DeepWaterDeliveryDeps, run: DeepWaterBriefRun, code: 'report_expired' | 'report_malformed',
): Promise<'refused'> => {
  await deps.prisma.$transaction((tx) => recordDeepWaterSummaryCaptureFailure(tx, {
    organizationId: run.organizationId, runId: run.id, code,
  }))
  console.warn(`[deep-water] summary capture ${run.id}: ${code}`)
  return 'refused'
}

/** Save a verified summary without completing, alerting, or waking the research's caller. */
export const saveDeepWaterSummary = async (
  deps: DeepWaterDeliveryDeps,
  run: DeepWaterBriefRun,
): Promise<'ready' | 'identity' | 'retry' | 'blocked' | 'refused'> => {
  const scoped = await prepareDeepWaterSource(deps, run)
  if (!scoped) return 'retry'
  deps = scoped
  if (run.scopeState?.summary?.pageId) return 'ready'
  if (!run.externalRunId || !run.connectorId || !run.uoaIdentity) return 'retry'
  if (!run.scopeState?.stages?.some((stage) => stage.id === 'summary' && stage.state === 'completed')) return 'retry'
  const read = await callDeepWaterLedgerTool(deps, {
    organizationId: run.organizationId,
    connectorId: run.connectorId,
    attribution: deepWaterSystemAttribution(run, { systemComponent: 'deep-water.delivery', identity: run.uoaIdentity }),
    toolCallId: `summary:${run.id}:report`,
    toolName: 'research_report',
    args: { id: run.externalRunId, kind: 'summary' },
    timeoutMs: DEEP_WATER_REPORT_TIMEOUT_MS,
  })
  if (read.outcome === 'identity') return 'identity'
  if (read.outcome === 'unavailable' || read.outcome === 'connector_missing') return 'retry'
  if (read.outcome === 'malformed') return captureRefusal(deps, run, 'report_malformed')
  if (read.outcome === 'refused') {
    if (isTransientLedgerRefusal(read.error) || read.error.code === 'not_ready') return 'retry'
    if (read.error.statusCode === 410 || read.error.code === 'expired') return captureRefusal(deps, run, 'report_expired')
    await blockDeepWaterDeliveryAttempt(deps, run, 'ledger_unavailable')
    return 'blocked'
  }
  const parsed = LedgerResearchReportSchema.safeParse(read.structured)
  if (!parsed.success || parsed.data.reportKind !== 'summary') return captureRefusal(deps, run, 'report_malformed')
  const report = parsed.data
  const destination = await resolveDeepWaterReportDestination(deps.prisma, run, deps)
  if (!destination) {
    await blockDeepWaterDeliveryAttempt(deps, run, 'knowledge_destination_unavailable')
    return 'blocked'
  }
  let fileId = run.scopeState.summary?.fileId
  if (!fileId) {
    const attribution = deepWaterDeliveryAttribution(run)
    const { attachment } = await deps.fileService.store({
      attribution,
      organizationId: run.organizationId,
      uploaderId: null,
      filename: deepWaterArtifactFileName({
        title: report.title ?? run.title, topic: run.input?.topic ?? run.queryPreview, reportKind: 'summary',
      }, 'report'),
      mime: 'text/markdown',
      body: Readable.from(Buffer.from(report.reportMarkdown, 'utf8')),
      scope: { projectId: destination.projectId, teamId: run.teamId },
    })
    const receipt = await deps.prisma.$transaction((tx) => recordDeepWaterSummaryFile(tx, {
      organizationId: run.organizationId, runId: run.id, researchId: run.externalRunId as string,
      fileId: attachment.id, truncated: report.truncated,
    }))
    if (!receipt.stored) await deps.fileService.delete(attachment.id, run.organizationId, attribution)
    fileId = receipt.fileId
  }
  const page = await ensureDeepWaterReportPage(deps, run, {
    destination, reportFileId: fileId, report,
    title: report.title ?? run.title ?? run.input?.topic ?? run.queryPreview,
    artifact: 'summary',
  })
  if (page.kind !== 'ok') {
    await blockDeepWaterDeliveryAttempt(deps, run, 'knowledge_destination_unavailable')
    return 'blocked'
  }
  const winningFileId = fileId
  await runDeepWaterTransaction(deps, async (tx, announce) => {
    if (await recordDeepWaterSummaryPage(tx, { organizationId: run.organizationId, runId: run.id,
      fileId: winningFileId, pageId: page.pageId, spaceId: page.spaceId })) {
      const saved = await readDeepWaterBriefRun(tx, { organizationId: run.organizationId, runId: run.id })
      if (saved) announce.run(saved)
    }
  })
  return 'ready'
}
