import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

export const providerModelId = 'qwen3.8-flash-next-gsq-rco-iq3_s'
export const hostId = '00000000-0000-4000-8000-0000000000e1'
export const manifestDigest = 'a'.repeat(64)
export const modelName = `endpoint:00000000-0000-4000-8000-000000000051:${
  createHash('sha256').update(providerModelId).digest('hex')}`
export const displayName = `Strata · ${providerModelId}`

/** Execute the source function, replacing only its database/authority dependencies.
 * This is mapper/API-shape evidence; the independent DB gate proves enrollment and scoping.
 */
export const sourceModelOption = async (root) => {
  const path = resolve(root, 'api/src/services/local-inference-model-options.ts')
  const source = await readFile(path, 'utf8')
  const model = { name: modelName, providerModelId, displayName, manifestDigest,
    capabilities: ['text'], identitySource: 'owner_configuration', numCtxCap: 8192,
    remoteHost: null, remoteModel: null, sizeBytes: 1, reportedAt: '2026-11-10T07:00:00.000Z' }
  const exports = {}
  const dependencies = {
    '@nessie/runtime': { resolveScopedSetting: async () => ({ value: true }),
      LOCAL_INFERENCE_ENABLED_SETTING_KEY: 'inference.localAgents.enabled' },
    '@nessie/team-admin': {},
    '@nessie/schemas': { ObservedLocalModelSchema: { array: () => ({
      safeParse: value => ({ success: true, data: value }),
    }) }, isExecutorLocalWeightsSource: value => value.identitySource === 'owner_configuration' },
    './local-inference-team-scope.js': { localInferenceHostTeamScope: async () => ({ executor: {
      pairingTeamId: 'fixture-team',
    } }) },
    './local-inference-model-context.js': { enteredModelContexts: async () => new Map(),
      modelContext: value => value.numCtxCap },
  }
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022 } }).outputText
  runInNewContext(code, { exports, Date, Map, require: name => {
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected mapper dependency: ${name}`)
    return dependencies[name]
  } }, { filename: path, timeout: 1000 })
  const options = await exports.listLocalInferenceModelOptions({ localInferenceHost: {
    findMany: async () => [{ id: hostId, role: 'local_weights', transport: 'executor', inventory: [model] }],
  } }, { organizationId: 'fixture-organization', teamId: 'fixture-team', userId: 'fixture-owner' })
  assert.equal(options.length, 1)
  const option = JSON.parse(JSON.stringify(options[0]))
  assert.equal(option.model, modelName)
  assert.equal(option.localManifestDigest, manifestDigest)
  assert.equal(option.providerDisplayName, 'OpenAI API')
  return { option, path, sourceSha256: createHash('sha256').update(source).digest('hex') }
}
