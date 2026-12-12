import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadConfig } from '@nessie/config'
import { applyDeepWaterStatusRead, createFileService, getStorage } from '@nessie/runtime'
import { LedgerResearchStatusDtoSchema } from '@nessie/schemas'
import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { openDeepWaterSeed } from './real-stack-ledger.mjs'

const fromRepo = (path) => import(pathToFileURL(resolve(REPO_ROOT, path)).href)
const { runDeepWaterTransaction } = await fromRepo('worker/dist/control/deepwater-announce.js')
const { watchDeepWaterRun } = await fromRepo('worker/dist/control/deepwater-watch.js')
const { readDeepWaterBriefRun } = await import('@nessie/runtime')

export const SUMMARY_MARKDOWN = '# Heat pumps in Victorian terraces\n\n'
  + '**Check insulation first.** Compare [field trials](https://example.com/trial).\n\n'
  + '| Decision | Check first |\n| --- | --- |\n| Installation | Heat-loss survey |\n'
  + '\n```text\nKeep the existing radiators if the survey supports it.\n```\n'
  + '\nEvidence agrees [7] and [18].\n\n[7] First field trial — https://example.org/first\n'
  + '[18] Second field trial — https://example.org/second\n'

/** Real canonical projection/import/storage; only Ledger status/report transport and identity signer are doubles. */
export const openResearchStageSeed = () => {
  const ledger = openDeepWaterSeed()
  const config = loadConfig()
  const files = createFileService({ prisma: ledger.prisma, storage: getStorage(config.storage),
    maxUploadBytes: config.storage.maxUploadBytes })
  const calls = []
  const pageIds = new Set()
  let status
  const deps = { ...ledger.deps, fileService: files, embeddingModel: null,
    ledgerIdentity: { requestHeaders: async () => ({ 'X-Nessie-Context': 'stage-fixture-signature' }) },
    dispatchMcpTool: async (input) => {
      const tool = input.spec.toolName
      calls.push({ tool, args: input.args })
      assert.ok(tool === 'research_status' || tool === 'research_report', 'no paid work may be launched')
      const structured = tool === 'research_status' ? status : {
        report_markdown: SUMMARY_MARKDOWN, references: [], depth: 'light',
        started_at: '2026-10-08T00:00:00Z', completed_at: '2026-10-08T00:00:03Z',
        truncated: false, title: status.title,
        report_kind: input.args.kind === 'summary' || status.output_tier === 'summary' ? 'summary' : 'full',
      }
      return { success: true, output: JSON.stringify(structured),
        raw: { isError: false, content: [], structuredContent: structured } }
    },
  }
  const update = async (brief, states, { tier = 'full', terminal = 'running' } = {}) => {
    status = { id: brief.id, status: terminal, title: brief.topic, output_tier: tier,
      stages: ['setup', 'search', 'research', 'summary', 'final_report'].map((id, index) => ({ id, state: states[index] })),
      stages_at: new Date().toISOString(), summary_ready: states[3] === 'completed',
      ...(terminal === 'failed' ? { error_code: 'final_failed' } : {}) }
    await runDeepWaterTransaction(deps, async (tx, announce) => {
      const applied = await applyDeepWaterStatusRead(tx, { organizationId: brief.organizationId,
        runId: brief.runId, status: LedgerResearchStatusDtoSchema.parse(status) })
      assert.equal(applied.applied, true)
      if (applied.applied && applied.changed) announce.run(applied.run)
    })
    // Watch runs the actual summary importer and terminal delivery, including their live authority checks.
    if (status.summary_ready || terminal !== 'running') {
      const target = { organizationId: brief.organizationId, runId: brief.runId }
      const run = await readDeepWaterBriefRun(ledger.prisma, target)
      assert.ok(run)
      await watchDeepWaterRun(deps, run)
      const saved = await readDeepWaterBriefRun(ledger.prisma, target)
      for (const pageId of [saved?.scopeState?.summary?.pageId, saved?.knowledgePageId]) {
        if (pageId) pageIds.add(pageId)
      }
    }
  }
  return { ...ledger, calls, pageIds, update }
}
