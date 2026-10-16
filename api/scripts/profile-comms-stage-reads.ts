/** Repeatable synthetic provider-boundary profile; it never contacts a live CRM. */
import { performance } from 'node:perf_hooks'
import { writeFile } from 'node:fs/promises'
import { createHubSpotCustomerProvider } from '../src/services/comms/hubspot-customer.js'
import { createDeepCrmCustomerProvider } from '../src/services/comms/deepcrm-customer.js'
import type { CustomerProvider } from '../src/services/comms/customer-provider.js'

const samples = 10
const stageCount = 10
const transportDelayMs = 5
const pause = () => new Promise((resolve) => setTimeout(resolve, transportDelayMs))
const scope = { orgId: 'fixture-org', teamId: 'fixture-team' }
const stages = Array.from({ length: stageCount }, (_, index) => ({ key: `stage-${index}`, label: `Stage ${index}` }))
const results = []
for (const kind of ['hubspot', 'deepcrm'] as const) {
  for (const operation of ['lifecycleSummary', 'lifecycleStages'] as const) {
    let metadataCalls = 0
    let recordCountCalls = 0
    const provider: CustomerProvider = kind === 'hubspot' ? createHubSpotCustomerProvider({
      ...scope, accessToken: 'fixture-only', fetchImpl: async (url) => {
        await pause()
        const metadata = String(url).endsWith('/contacts/lifecyclestage')
        if (metadata) metadataCalls += 1
        else recordCountCalls += 1
        return new Response(JSON.stringify(metadata
          ? { options: stages.map((stage, index) => ({ value: stage.key, label: stage.label, displayOrder: index })) }
          : { total: 2 }), { status: 200 })
      },
    }) : createDeepCrmCustomerProvider({
      ...scope, objectType: 'person', displayNameAttribute: 'name', call: async (tool) => {
        await pause()
        const metadata = tool === 'crm_schema_get'
        if (metadata) metadataCalls += 1
        else recordCountCalls += 1
        return { content: [], structuredContent: metadata ? { attributes: [{
          slug: 'lifecycle_stage', type: 'select', config: { options: stages.map((stage) => ({ id: stage.key, label: stage.label })) },
        }] } : { count: 2 } }
      },
    })
    const timings = []
    for (let index = 0; index < samples; index += 1) {
      const start = performance.now()
      await provider[operation]()
      timings.push(Math.round((performance.now() - start) * 100) / 100)
    }
    const sorted = [...timings].sort((a, b) => a - b)
    results.push({ provider: kind, operation, samples, stages: stageCount,
      metadataCalls, recordCountCalls, timingsMs: timings,
      medianMs: (sorted[4]! + sorted[5]!) / 2 })
  }
}
const output = { host: process.env.COMPUTERNAME ?? process.platform,
  boundary: 'Real provider adapters with synthetic transport; no authentication, SQL or real CRM latency',
  comparison: 'Previous label read used lifecycleSummary; new label read uses lifecycleStages',
  transportDelayMs, results }
const json = JSON.stringify(output, null, 2) + '\n'
if (process.argv[2]) await writeFile(process.argv[2], json)
process.stdout.write(json)
