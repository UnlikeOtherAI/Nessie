import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { parse } from 'yaml'
import { promoteImage } from './promote-ci-image.mjs'

const sha = 'a'.repeat(40)
const branchSha = 'c'.repeat(40)
const options = { archive: '/tmp/image.tar', name: 'app', sha, prefix: 'ghcr.io/unlikeotherai/nessie' }
const labelled = (revision) => JSON.stringify([{ Config: { Labels: { 'org.opencontainers.image.revision': revision } } }])

test('publishes the loaded, revision-verified image without rebuilding', () => {
  const commands = []
  promoteImage(options, (args) => {
    commands.push(args)
    return labelled(sha)
  })
  assert.deepEqual(commands, [
    ['load', '--input', '/tmp/image.tar'],
    ['image', 'inspect', `nessie-ci-app:${sha}`],
    ['tag', `nessie-ci-app:${sha}`, `ghcr.io/unlikeotherai/nessie-app:${sha}`],
    ['push', `ghcr.io/unlikeotherai/nessie-app:${sha}`],
  ])
})

// The gate verified main through a branch run on the identical tree: the image
// carries the branch commit, and is published as the main commit.
test('publishes a tree-verified branch image under the gated main SHA', () => {
  const commands = []
  promoteImage({ ...options, sourceSha: branchSha }, (args) => {
    commands.push(args)
    return labelled(branchSha)
  })
  assert.deepEqual(commands, [
    ['load', '--input', '/tmp/image.tar'],
    ['image', 'inspect', `nessie-ci-app:${branchSha}`],
    ['tag', `nessie-ci-app:${branchSha}`, `ghcr.io/unlikeotherai/nessie-app:${sha}`],
    ['push', `ghcr.io/unlikeotherai/nessie-app:${sha}`],
  ])
})

test('missing or mismatched revision never reaches tag or push', () => {
  for (const [sourceSha, labels] of [
    [sha, {}],
    [sha, { 'org.opencontainers.image.revision': 'b'.repeat(40) }],
    // A branch image must carry the branch commit, not the main one.
    [branchSha, { 'org.opencontainers.image.revision': sha }],
  ]) {
    const commands = []
    assert.throws(() => promoteImage({ ...options, sourceSha }, (args) => {
      commands.push(args[0])
      return JSON.stringify([{ Config: { Labels: labels } }])
    }), /revision/)
    assert.deepEqual(commands, ['load', 'image'])
  }
})

test('an invalid source identity is refused before anything loads', () => {
  for (const sourceSha of ['', 'main', 'C'.repeat(40)]) {
    const commands = []
    assert.throws(() => promoteImage({ ...options, sourceSha }, (args) => {
      commands.push(args)
      return '[]'
    }), /Invalid production image identity/)
    assert.deepEqual(commands, [])
  }
})

test('Deploy downloads from the selected trusted run, with no rebuild on artifact failure', async () => {
  const deploy = parse(await readFile(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8'))
  const steps = deploy.jobs.build.steps
  const download = steps.find((step) => step.uses === 'actions/download-artifact@v4')
  assert.equal(download.with['run-id'], '${{ needs.gate.outputs.ci_run_id }}')
  assert.equal(download['continue-on-error'], undefined)
  const build = steps.find((step) => step.uses === 'docker/build-push-action@v6')
  assert.equal(build.if, "steps.contract.outputs.artifacts == 'false'")
  const publish = steps.find((step) => step.name === 'Publish verified CI image')
  assert.equal(publish.if, "steps.contract.outputs.artifacts == 'true'")
  assert.equal(publish.env.IMAGE_SHA, '${{ needs.gate.outputs.sha }}')
  assert.equal(publish.env.IMAGE_SOURCE_SHA, '${{ needs.gate.outputs.source_sha }}')
  const ci = parse(await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'))
  const upload = ci.jobs.images.steps.find((step) => step.uses === 'actions/upload-artifact@v4')
  // All three images may restore what other jobs compiled, never on the nightly
  // run, and build everything themselves when no cache is handed to them.
  const shared = ci.jobs.images.steps.find((step) => step.id === 'turbo')
  assert.match(shared.uses, /caching-for-turbo@[0-9a-f]{40}$/)
  assert.ok(shared.if.includes("github.event_name != 'schedule'"))
  const image = ci.jobs.images.steps.find((step) => String(step.uses).startsWith('docker/build-push-action@'))
  assert.equal(image.with.network, 'host')
  assert.ok(image.with['build-args'].includes("steps.turbo.outcome == 'success' && format('TURBO_API={0}', env.TURBO_API)"))
  const dockerfile = await readFile(new URL('../infrastructure/docker/Dockerfile.app', import.meta.url), 'utf8')
  assert.ok(dockerfile.includes('ARG TURBO_API=""'))
  assert.ok(dockerfile.includes('unset TURBO_API TURBO_TEAM'))
  assert.ok(!dockerfile.includes('ARG TURBO_TOKEN'))
  for (const [surface, file] of [
    ['app', '../infrastructure/docker/Dockerfile.app'],
    ['admin', '../infrastructure/docker/Dockerfile.admin'],
    ['web', '../infrastructure/docker/Dockerfile.web'],
  ]) {
    const content = await readFile(new URL(file, import.meta.url), 'utf8')
    assert.ok(
      content.includes(`--mount=type=cache,id=turbo-cache-${surface},target=/root/.cache/turbo`),
      `Dockerfile.${surface} must mount its per-image BuildKit Turbo cache`,
    )
    assert.ok(
      content.includes('export TURBO_CACHE_DIR=/root/.cache/turbo'),
      `Dockerfile.${surface} must point TURBO_CACHE_DIR at the mounted BuildKit cache`,
    )
    assert.ok(
      content.includes('--mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store'),
      `Dockerfile.${surface} must mount the BuildKit pnpm store`,
    )
  }
  // Production Docker images are excluded from PR CI (`queue/**`) and run on
  // `refs/heads/main` (post-merge via `publish-images.yml`) and nightly `schedule`.
  assert.equal(ci.jobs.images.if, "github.ref == 'refs/heads/main' || github.event_name == 'schedule'")
  assert.equal(ci.env.QUEUE, "${{ startsWith(github.ref, 'refs/heads/queue/') }}")
  assert.deepEqual(ci.on.push.branches, ['queue/**'])
  const reuse = ci.jobs.images.steps.find((step) => step.id === 'reuse')
  assert.ok(reuse.if.includes("github.ref == 'refs/heads/main'"))
  assert.equal(reuse.env.IMAGE_BASE_RUN_ID, '${{ needs.scope.outputs.base_run_id }}')
  assert.equal(reuse.run, 'node scripts/reuse-ci-image.mjs')
  assert.equal(upload.with['retention-days'],
    "${{ github.ref == 'refs/heads/main' && 3 || 2 }}")
  assert.equal(upload.with.name, download.with.name)
  assert.equal(upload.with.overwrite, true) // full and failed-job reruns both work
  assert.equal(upload.with['if-no-files-found'], 'error')
  assert.ok(ci.jobs['other-tests'].steps.some((step) => step.run?.includes('node scripts/ci-tests.mjs')))

  // Post-merge `publish-images.yml` packages only changed images on `main` using
  // the warm Turbo cache across all three images.
  const pubImages = parse(await readFile(new URL('../.github/workflows/publish-images.yml', import.meta.url), 'utf8'))
  assert.deepEqual(pubImages.on.push.branches, ['main'])
  const pubBuild = pubImages.jobs.images.steps.find((step) => String(step.uses).startsWith('docker/build-push-action@'))
  assert.equal(pubBuild.with.network, 'host')
  assert.equal(pubBuild.with.outputs, '${{ steps.local_cache.outputs.image_output }}')
  assert.ok(pubBuild.with['build-args'].includes('SKIP_DOCKER_LINT=true'))
  assert.ok(pubBuild.with['build-args'].includes("format('TURBO_API={0}', env.TURBO_API)"))
  const pubUpload = pubImages.jobs.images.steps.find((step) => step.uses === 'actions/upload-artifact@v4')
  assert.equal(pubUpload.with.name, download.with.name)
  assert.equal(pubUpload.with['compression-level'], 0)
  assert.equal(pubUpload.with['retention-days'], 3)
  const pubReuse = pubImages.jobs.images.steps.find((step) => step.id === 'reuse')
  assert.equal(pubReuse.env.CI_SCOPE_WORKFLOW, 'publish-images.yml')
  assert.equal(pubReuse.env.IMAGE_REUSE_CACHE_DIR, '/cache/nessie-ci-verified-images')
  assert.equal(
    pubImages.jobs.images.steps.some((step) => String(step.run ?? '').includes('--save')),
    false,
    'publish-images.yml must never save reusable images from an untrusted runner slot',
  )
  const runnerConfig = parse(await readFile(new URL('../infrastructure/forgejo/config.yml', import.meta.url), 'utf8'))
  assert.match(runnerConfig.container.options, /-v \/cache\/nessie-ci-verified-images:\/cache\/nessie-ci-verified-images:ro/)
  assert.ok(runnerConfig.container.valid_volumes.includes('/cache/nessie-ci-verified-images'))
  const runnerScript = await readFile(new URL('../infrastructure/forgejo/run-ci-job.sh', import.meta.url), 'utf8')
  assert.match(runnerScript, /-v "\$verified_image_cache:\/cache\/nessie-ci-verified-images:ro"/)
  assert.match(runnerScript, /install -d -o 0 -g 0 -m 0755 "\$verified_image_cache"/)
  const rotate = pubImages.jobs.images.steps.find((step) => step.name?.startsWith('Promote BuildKit NVMe cache'))
  assert.ok(pubImages.jobs.images.steps.indexOf(pubUpload) < pubImages.jobs.images.steps.indexOf(rotate))
  assert.equal(rotate['continue-on-error'], true)
  assert.equal(rotate.env.BASE_KEY, '${{ steps.local_cache.outputs.base_key }}')
  assert.ok(rotate.run.includes('stamp "$CACHE_EXPORT" "$BASE_KEY"'))
})
