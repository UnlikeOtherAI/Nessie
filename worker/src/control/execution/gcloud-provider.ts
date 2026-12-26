import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { loadConfig } from '@nessie/config'
import { runCommand } from './command-runner.js'
import {
  assertGcloudIdentifier,
  assertGcloudResourcePath,
  assertGcloudScopes,
  assertGcloudServiceAccount,
  assertGcloudTags,
  buildGcloudRunJobArgs,
  encodeGcloudKeyValueFlag,
} from './gcloud-validation.js'
export { buildGcloudRunJobArgs } from './gcloud-validation.js'
import { mergeLaunchConfig } from './launch-config.js'
import { buildGcloudInstanceName, buildGcloudLabels, sanitizeNamePart } from './naming.js'
import { parseString, parseStringArray, parseStringRecord } from './stored-json.js'
import type {
  ProviderProbe,
  ProviderProvisionResult,
  ProviderTerminationResult,
  ProvisioningContext,
  TerminationContext,
} from './types.js'

export const probeGcloud = async (): Promise<ProviderProbe> => {
  try {
    const { stdout } = await runCommand('gcloud', ['--version'])
    const versionLine = stdout
      .split('\n')
      .find((line) => line.toLowerCase().includes('google cloud sdk'))
    return {
      available: true,
      capabilities: ['vm', 'function'],
      metadata: {
        source: 'worker',
        version: versionLine ?? 'unknown',
      },
    }
  } catch (error) {
    return {
      available: false,
      capabilities: ['vm', 'function'],
      metadata: {
        source: 'worker',
        error: error instanceof Error ? error.message : 'gcloud unavailable',
      },
    }
  }
}

const gcloudLaunchConfig = (context: ProvisioningContext): Record<string, unknown> =>
  mergeLaunchConfig(context.instance.template.launchConfig, context.instance.launchConfig)

// Where a target's name came from, which decides whether the reference may be
// written to the instance row before the machine exists. `instance-id` means
// the name is `buildGcloudInstanceName(instance.id)` and therefore belongs to
// exactly one instance row. `launch-config` means it was pinned — see
// `deriveGcloudProviderInstanceRef`.
type GcloudNameSource = 'instance-id' | 'launch-config'

type GcloudVmTarget = {
  metadata: Record<string, unknown>
  name: string
  nameSource: GcloudNameSource
  projectId: string
  providerInstanceRef: string
  zone: string
}

type GcloudFunctionTarget = {
  image: string
  jobName: string
  metadata: Record<string, unknown>
  nameSource: GcloudNameSource
  projectId: string
  providerInstanceRef: string
  region: string
}

// The single place a `gcloud:vm:…` reference is spelled, and the single place
// the VM's name is decided. `buildGcloudVmArgs` and
// `deriveGcloudProviderInstanceRef` both go through it, so the reference
// written to the instance row *before* `gcloud compute instances create` runs
// and the one written after it returns cannot drift apart. It also reports
// where the name came from, which is what lets the pre-provision write refuse a
// name the instance row does not own. Returns null when the launch config
// cannot name a target; the caller decides whether that is a provisioning error
// or simply nothing to derive.
const resolveGcloudVmTarget = (
  context: ProvisioningContext,
  config: Record<string, unknown>,
): GcloudVmTarget | null => {
  const projectId = parseString(config['projectId'])
  const zone = parseString(config['zone'])
  if (!projectId || !zone) {
    return null
  }

  const pinnedName = parseString(config['instanceName'])
  const name = pinnedName ?? buildGcloudInstanceName(context.instance.id)

  return {
    metadata: {
      instanceName: name,
      projectId,
      zone,
    },
    name,
    nameSource: pinnedName ? 'launch-config' : 'instance-id',
    projectId,
    providerInstanceRef: `gcloud:vm:${projectId}:${zone}:${name}`,
    zone,
  }
}

// The same contract for Cloud Run jobs: one spelling of `gcloud:function:…`,
// one decision about `jobName`, shared by the deploy/execute arg builder and
// the pre-provision derivation.
const resolveGcloudFunctionTarget = (
  context: ProvisioningContext,
  config: Record<string, unknown>,
): GcloudFunctionTarget | null => {
  const projectId = parseString(config['projectId'])
  const region = parseString(config['region'])
  const image = parseString(config['image']) ?? context.instance.template.image ?? undefined
  if (!projectId || !region || !image) {
    return null
  }

  const pinnedName = parseString(config['jobName'])
  const jobName = pinnedName ?? buildGcloudInstanceName(context.instance.id)

  return {
    image,
    jobName,
    metadata: {
      jobName,
      projectId,
      region,
    },
    nameSource: pinnedName ? 'launch-config' : 'instance-id',
    projectId,
    providerInstanceRef: `gcloud:function:${projectId}:${region}:${jobName}`,
    region,
  }
}

// The reference a gcloud provision *will* create, computed before the provider
// is called, so `allocateExecutionEnvironmentInstance` can record the intent
// before the side effect. It comes from the same `resolveGcloud*Target` the
// provision uses, so the string written beforehand and the one
// `persistProvisionSuccess` overwrites it with cannot drift.
//
// Derived only when the name is `buildGcloudInstanceName(instance.id)`. A
// pinned `instanceName`/`jobName` derives NOTHING, and that refusal is the
// whole point: the pin lives on the template, so every instance launched from
// that template resolves the identical name. Writing it early would make one
// instance's row name a machine another instance's row also names. Instance A
// provisions `builder` and is running; instance B derives the same reference,
// gcloud rejects its create as already-exists, B is marked failed — and any
// later terminate of B, user-requested or enqueued by the lease sweep, would
// delete A's live VM. A reference the row cannot own exclusively is worse than
// no reference: the sweep's job is to reclaim an abandoned machine, never to
// take a healthy one with it. So a pinned-name template keeps exactly the
// behaviour it had before this write existed — the reference appears only after
// a provision that actually succeeded, in `persistProvisionSuccess`.
//
// Null also means an incomplete launch config (the provision is about to throw
// over the same fields) or a mode this provider does not implement.
export const deriveGcloudProviderInstanceRef = (
  context: ProvisioningContext,
): string | null => {
  const config = gcloudLaunchConfig(context)

  const target =
    context.instance.template.mode === 'vm'
      ? resolveGcloudVmTarget(context, config)
      : context.instance.template.mode === 'function'
        ? resolveGcloudFunctionTarget(context, config)
        : null

  if (!target || target.nameSource !== 'instance-id') {
    return null
  }

  return target.providerInstanceRef
}

export type GcloudProvisionAllowlists = {
  projects: readonly string[]
  serviceAccounts: readonly string[]
}

const resolveGcloudAllowlists = (
  override?: GcloudProvisionAllowlists,
): GcloudProvisionAllowlists => {
  if (override) return override
  const execution = loadConfig().execution
  return {
    projects: execution.gcloudAllowedProjects,
    serviceAccounts: execution.gcloudAllowedServiceAccounts,
  }
}

const assertAllowedGcloudProject = (
  projectId: string,
  allowlists: GcloudProvisionAllowlists,
): void => {
  if (!allowlists.projects.includes(projectId)) {
    throw new Error('GCLOUD_PROJECT_NOT_ALLOWED')
  }
}

const assertAllowedGcloudServiceAccount = (
  serviceAccount: string,
  allowlists: GcloudProvisionAllowlists,
): void => {
  if (!allowlists.serviceAccounts.includes(serviceAccount)) {
    throw new Error('GCLOUD_SERVICE_ACCOUNT_NOT_ALLOWED')
  }
}

const buildGcloudVmArgs = async (
  context: ProvisioningContext,
  allowlists: GcloudProvisionAllowlists,
): Promise<{
  args: string[]
  cleanup: Array<() => Promise<void>>
  metadata: Record<string, unknown>
  providerInstanceRef: string
}> => {
  const config = gcloudLaunchConfig(context)
  const target = resolveGcloudVmTarget(context, config)
  if (!target) {
    throw new Error('GCLOUD_VM_PROJECT_AND_ZONE_REQUIRED')
  }
  const name = assertGcloudIdentifier(target.name, 'instance_name')
  const projectId = assertGcloudIdentifier(target.projectId, 'project_id')
  assertAllowedGcloudProject(projectId, allowlists)
  const zone = assertGcloudIdentifier(target.zone, 'zone')

  const args = [
    'compute',
    'instances',
    'create',
    name,
    '--project',
    projectId,
    '--zone',
    zone,
    '--quiet',
    '--format=json',
  ]

  const machineType = assertGcloudResourcePath(
    parseString(config['machineType']) ?? 'e2-standard-2',
    'machine_type',
  )
  args.push('--machine-type', machineType)

  const sourceMachineImage = parseString(config['sourceMachineImage'])
  const image = parseString(config['image']) ?? context.instance.template.image ?? undefined
  const imageProject = parseString(config['imageProject'])
  const imageFamily = parseString(config['imageFamily'])

  if (sourceMachineImage) {
    args.push('--source-machine-image', assertGcloudResourcePath(sourceMachineImage, 'source_machine_image'))
  } else if (image) {
    args.push('--image', assertGcloudResourcePath(image, 'image'))
    if (imageProject) {
      args.push('--image-project', assertGcloudIdentifier(imageProject, 'image_project'))
    }
  } else if (imageFamily && imageProject) {
    args.push(
      '--image-family',
      assertGcloudIdentifier(imageFamily, 'image_family'),
      '--image-project',
      assertGcloudIdentifier(imageProject, 'image_project'),
    )
  } else {
    throw new Error('GCLOUD_VM_IMAGE_REQUIRED')
  }

  const serviceAccount = parseString(config['serviceAccount'])
  if (serviceAccount) {
    const validatedSa = assertGcloudServiceAccount(serviceAccount)
    assertAllowedGcloudServiceAccount(validatedSa, allowlists)
    args.push('--service-account', validatedSa)
  }

  const network = parseString(config['network'])
  if (network) {
    args.push('--network', assertGcloudResourcePath(network, 'network'))
  }
  const subnet = parseString(config['subnet'])
  if (subnet) {
    args.push('--subnet', assertGcloudResourcePath(subnet, 'subnet'))
  }

  const scopes = assertGcloudScopes(parseStringArray(config['scopes']))
  if (scopes.length > 0) {
    args.push('--scopes', scopes.join(','))
  }

  const tags = assertGcloudTags(parseStringArray(config['tags']))
  if (tags.length > 0) {
    args.push('--tags', tags.join(','))
  }

  const labels = {
    ...buildGcloudLabels({
      instanceId: context.instance.id,
      organizationId: context.instance.organizationId,
    }),
    ...Object.fromEntries(
      Object.entries(parseStringRecord(config['labels'])).map(([key, value]) => [
        sanitizeNamePart(key).replace(/-/g, '_').slice(0, 63),
        sanitizeNamePart(value).slice(0, 63),
      ]),
    ),
  }
  if (Object.keys(labels).length > 0) {
    args.push(
      '--labels',
      Object.entries(labels)
        .map(([key, value]) => `${key}=${value}`)
        .join(','),
    )
  }

  const metadata = {
    ...parseStringRecord(config['metadata']),
    nessie_instance_id: context.instance.id,
  }
  if (Object.keys(metadata).length > 0) {
    args.push('--metadata', encodeGcloudKeyValueFlag(metadata, 'metadata'))
  }

  const cleanup: Array<() => Promise<void>> = []
  const startupScript = parseString(config['startupScript'])
  if (startupScript) {
    const dir = await mkdtemp(path.join(tmpdir(), 'nessie-gcloud-'))
    const startupScriptPath = path.join(dir, 'startup.sh')
    await writeFile(startupScriptPath, startupScript, 'utf8')
    args.push('--metadata-from-file', `startup-script=${startupScriptPath}`)
    cleanup.push(async () => {
      await rm(dir, { force: true, recursive: true })
    })
  }

  return {
    args,
    cleanup,
    metadata: target.metadata,
    providerInstanceRef: target.providerInstanceRef,
  }
}

const buildGcloudFunctionArgs = (
  context: ProvisioningContext,
  allowlists: GcloudProvisionAllowlists,
): {
  deployArgs: string[]
  executeArgs: string[]
  metadata: Record<string, unknown>
  providerInstanceRef: string
} => {
  const config = gcloudLaunchConfig(context)
  const target = resolveGcloudFunctionTarget(context, config)
  if (!target) {
    throw new Error('GCLOUD_FUNCTION_PROJECT_REGION_IMAGE_REQUIRED')
  }
  const { image, jobName, projectId, region } = target
  assertAllowedGcloudProject(assertGcloudIdentifier(projectId, 'project_id'), allowlists)
  const serviceAccount = parseString(config['serviceAccount'])
  if (serviceAccount) {
    assertAllowedGcloudServiceAccount(assertGcloudServiceAccount(serviceAccount), allowlists)
  }

  const env = parseStringRecord(config['env'])
  const tasks = parseString(config['tasks'])
  const maxRetries = parseString(config['maxRetries'])
  const { deployArgs, executeArgs } = buildGcloudRunJobArgs({
    env,
    image,
    jobName,
    projectId,
    region,
    ...(tasks ? { tasks } : {}),
    ...(maxRetries ? { maxRetries } : {}),
  })

  return {
    deployArgs,
    executeArgs,
    metadata: target.metadata,
    providerInstanceRef: target.providerInstanceRef,
  }
}

export const provisionGcloud = async (
  context: ProvisioningContext,
  options: { allowlists?: GcloudProvisionAllowlists } = {},
): Promise<ProviderProvisionResult> => {
  const allowlists = resolveGcloudAllowlists(options.allowlists)
  if (context.instance.template.mode === 'vm') {
    const { args, cleanup, metadata, providerInstanceRef } = await buildGcloudVmArgs(
      context,
      allowlists,
    )
    try {
      await runCommand('gcloud', args)
    } finally {
      await Promise.all(cleanup.map((fn) => fn()))
    }

    return {
      providerInstanceRef,
      status: 'ready',
      metadata,
    }
  }

  if (context.instance.template.mode !== 'function') {
    throw new Error(`GCLOUD_MODE_UNSUPPORTED:${context.instance.template.mode}`)
  }

  const { deployArgs, executeArgs, metadata, providerInstanceRef } = buildGcloudFunctionArgs(
    context,
    allowlists,
  )

  await runCommand('gcloud', deployArgs)
  await runCommand('gcloud', executeArgs)

  return {
    providerInstanceRef,
    status: 'terminated',
    metadata,
  }
}

// Always `terminated`, and that is a statement about the reference rather than
// about optimism: `gcloud:<kind>:<project>:<zone|region>:<name>` is a global
// address, so whichever replica claims the terminate is talking to the one API
// that owns the resource. A `not found` from it means the machine is gone
// everywhere, not merely absent from the daemon this instance happens to run —
// which is exactly the distinction `terminateDocker` cannot make.
export const terminateGcloud = async (
  context: TerminationContext,
): Promise<ProviderTerminationResult> => {
  const ref = context.instance.providerInstanceRef
  if (!ref) {
    return { metadata: {}, outcome: 'terminated' }
  }

  const parts = ref.split(':')
  if (parts.length !== 5 || parts[0] !== 'gcloud') {
    return { metadata: {}, outcome: 'terminated' }
  }

  if (parts[1] === 'vm') {
    const projectId = assertGcloudIdentifier(parts[2]!, 'project_id')
    const zone = assertGcloudIdentifier(parts[3]!, 'zone')
    const name = assertGcloudIdentifier(parts[4]!, 'instance_name')
    try {
      await runCommand('gcloud', [
        'compute', 'instances', 'delete', name,
        '--project', projectId, '--zone', zone, '--quiet',
      ])
    } catch (error) {
      if (!(error instanceof Error) || !error.message.toLowerCase().includes('not found')) {
        throw error
      }
    }

    return {
      metadata: { instanceName: name, projectId, terminatedBy: 'gcloud', zone },
      outcome: 'terminated',
    }
  }

  const projectId = assertGcloudIdentifier(parts[2]!, 'project_id')
  const region = assertGcloudIdentifier(parts[3]!, 'region')
  const jobName = assertGcloudIdentifier(parts[4]!, 'job_name')
  try {
    await runCommand('gcloud', [
      'run', 'jobs', 'delete', jobName,
      '--project', projectId, '--region', region, '--quiet',
    ])
  } catch (error) {
    if (!(error instanceof Error) || !error.message.toLowerCase().includes('not found')) {
      throw error
    }
  }

  return {
    metadata: { jobName, projectId, region, terminatedBy: 'gcloud' },
    outcome: 'terminated',
  }
}
