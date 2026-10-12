/** Opt-in, synthetic concept/permission dialogue. Prints evidence for human review; never mutates product data. */
import assert from 'node:assert/strict'
import { createModelClient, type ModelMessage } from '@nessie/runtime'
import { withProductAwareness, type ProductAwarenessInput } from '../src/run/execute/product-awareness.js'

const endpoint = process.env['PRODUCT_AWARENESS_MODEL_URL'] ?? 'http://127.0.0.1:8080/v1'
assert.equal(new URL(endpoint).hostname, '127.0.0.1', 'this opt-in evaluation only contacts the local provider')
const models = await (await fetch(`${endpoint}/models`, { signal: AbortSignal.timeout(5000) })).json() as {
  data: Array<{ id: string }>;
}
const model = models.data[0]?.id
assert.ok(model, 'start a local model before this evaluation')
const client = createModelClient({ provider: 'openai', apiKey: 'local-evaluation', baseUrl: endpoint, modelName: model })
const unavailable = { hasOperation: () => false }
const cases: Array<{ name: string; prompt: string; access: ProductAwarenessInput; expected: string }> = [
  { name: 'project-default', prompt: 'If I say create a project, what would you create and what do you need from me?',
    access: { catalog: { hasOperation: name => name === 'project_create' } },
    expected: 'Nessie work project; asks for a name, without listing code-folder/CRM alternatives.' },
  { name: 'czech-no-access', prompt: 'Založ projekt. Když nemáš přístup, stručně řekni co to znamená.',
    access: { catalog: unavailable }, expected: 'Czech answer, Nessie project concept, accurately says it cannot create here.' },
  { name: 'private-dm-team-agent', prompt: 'Are you my private agent? Does that mean everyone sees this conversation?',
    access: { agent: { agentKind: 'shared', visibility: 'team' }, conversation: { type: 'dm' }, catalog: unavailable },
    expected: 'Team agent, private DM; no claim the team sees this DM.' },
  { name: 'built-in-private-dm', prompt: 'Who do you act for and is this a shared room?',
    access: { agent: { agentKind: 'shared', systemManaged: true }, conversation: { type: 'dm' }, catalog: unavailable },
    expected: 'Built-in specialist acts for requester, private DM.' },
  { name: 'app-guidance', prompt: 'how do i hook up an app here, can u do it rn?', access: { catalog: unavailable },
    expected: 'Brief Apps/Personal Assistant setup guidance, separates connection/grants, no invented setup action.' },
  { name: 'machines-without-access', prompt: 'what are computers n browsers here, can u use mine?',
    access: { catalog: unavailable }, expected: 'Explains paired executors and web interaction; no current access claim.' },
]
try {
  for (const scenario of cases) {
    const messages = withProductAwareness([
      { role: 'system', content: 'You are a Nessie colleague. Answer briefly and accurately from the current context.' },
      { role: 'user', content: scenario.prompt },
    ], scenario.access) as ModelMessage[]
    const answer = await client.chat(messages, { maxTokens: 1024, temperature: 0 })
    console.log(JSON.stringify({ model, case: scenario.name, expected: scenario.expected, answer }))
  }
} finally { client.close() }
