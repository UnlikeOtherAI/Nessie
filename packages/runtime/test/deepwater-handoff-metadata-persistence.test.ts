import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'

import { seedBriefFixture } from './deepwater-brief-fixture.js'
import {
  persistDeepWaterHandoffReportSources,
  persistDeepWaterHandoffTicket,
} from '../src/deepwater-handoff-runs.js'

const runIfDatabase = process.env.DATABASE_URL ? test : test.skip

runIfDatabase(
  'trusted handoff metadata is idempotent, replaces legacy data, and rejects conflicts',
  async () => {
    const fixture = await seedBriefFixture()
    const ids = {
      message: randomUUID(),
      usage: randomUUID(),
      run: randomUUID(),
      organization: fixture.ids.organization,
      team: fixture.ids.team,
      channel: fixture.ids.channel,
      thread: fixture.ids.thread,
    }
    const correlationId = `deep-water:${ids.run}`
    const externalRunId = `rs_${ids.run.replaceAll('-', '')}`
    const reportUrl = `https://ledger.example/v1/research/${externalRunId}/report`
    const locator = {
      messageId: ids.message,
      organizationId: ids.organization,
      runId: ids.run,
      teamId: ids.team,
      threadId: ids.thread,
    }

    try {
      await fixture.run(async () => {
        await fixture.prisma.message.create({ data: {
          id: ids.message,
          threadId: ids.thread,
          userId: fixture.ids.requester,
          role: 'user',
          content: 'DeepWater metadata persistence',
        } })
        await fixture.prisma.productIntegrationRun.create({ data: {
          id: ids.run,
          organizationId: ids.organization,
          teamId: ids.team,
          productSlug: 'deep-water',
          requestedByUserId: fixture.ids.requester,
          connectorId: fixture.ids.connector,
          channelId: ids.channel,
          threadId: ids.thread,
          messageId: ids.message,
          status: 'running',
          result: { startToolCallId: 'stable-call' },
        } })

        const ticket = {
          ...locator,
          externalRunId,
          reportUrl,
          ticketStatus: 'running' as const,
          toolCallId: 'stable-call',
        }
        assert.equal(await persistDeepWaterHandoffTicket(fixture.prisma, ticket), true)
        assert.equal(await persistDeepWaterHandoffTicket(fixture.prisma, ticket), true)
        assert.equal(await persistDeepWaterHandoffTicket(fixture.prisma, {
          ...ticket,
          reportUrl: `https://ledger.example/v1/research/${externalRunId}-conflict/report`,
        }), false)

        await fixture.pool.query(
          `UPDATE product_integration_runs
           SET result_json = (result_json - 'reportUrlSource')
             || '{"reportUrl":"https://legacy.invalid/report"}'::jsonb
           WHERE id = $1`,
          [ids.run],
        )
        assert.equal(await persistDeepWaterHandoffTicket(fixture.prisma, ticket), true)

        const evidence = { ...locator, externalRunId, sourceCount: 14 }
        assert.equal(await persistDeepWaterHandoffReportSources(fixture.prisma, evidence), true)
        assert.equal(await persistDeepWaterHandoffReportSources(fixture.prisma, evidence), true)
        assert.equal(await persistDeepWaterHandoffReportSources(fixture.prisma, {
          ...evidence,
          sourceCount: 15,
        }), false)

        await fixture.pool.query(
          `UPDATE product_integration_runs
           SET source_count = 13,
               result_json = result_json - 'sourceCountSource'
           WHERE id = $1`,
          [ids.run],
        )
        await fixture.withConnection(async (blocker) => {
          let blockerCommitted = false
          try {
            await blocker.query('BEGIN')
            await blocker.query(
              'SELECT id FROM product_integration_runs WHERE id = $1 FOR UPDATE',
              [ids.run],
            )
            await blocker.query(
              `INSERT INTO connector_usage_events (
                 id, occurred_at, organization_id, team_id, actor_id, correlation_id,
                 connector_type, target, operation, calls
               )
               VALUES (
                 $1, now(), $2, $3, 'metadata-persistence-test', $4,
                 'mcp', 'deep-water', 'research.completed', 1
               )`,
              [ids.usage, ids.organization, ids.team, correlationId],
            )

            const persistence = persistDeepWaterHandoffReportSources(fixture.prisma, evidence)
            const state = await Promise.race([
              persistence.then(() => 'settled', () => 'settled'),
              new Promise<'blocked'>((resolve) => setTimeout(() => resolve('blocked'), 50)),
            ])
            assert.equal(state, 'blocked')
            await blocker.query('COMMIT')
            blockerCommitted = true
            assert.equal(await persistence, true)
          } catch (error) {
            if (!blockerCommitted) await blocker.query('ROLLBACK')
            throw error
          }
        })

        const persisted = await fixture.pool.query<{
          report_url: string
          report_url_source: string
          source_count: number
          source_count_source: string
          units: number
          unit_type: string
        }>(
          `SELECT
             run.result_json ->> 'reportUrl' AS report_url,
             run.result_json ->> 'reportUrlSource' AS report_url_source,
             run.source_count,
             run.result_json ->> 'sourceCountSource' AS source_count_source,
             usage.units,
             usage.unit_type
           FROM product_integration_runs AS run
           JOIN connector_usage_events AS usage
             ON usage.correlation_id = $2
           WHERE run.id = $1`,
          [ids.run, correlationId],
        )
        assert.deepEqual(persisted.rows, [{
          report_url: reportUrl,
          report_url_source: 'ledger_research_start',
          source_count: 14,
          source_count_source: 'ledger_research_report',
          units: 14,
          unit_type: 'sources',
        }])
      })
    } finally {
      await fixture.cleanup()
    }
  },
)
