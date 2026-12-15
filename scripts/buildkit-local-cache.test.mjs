import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  computeBaseCacheKey,
  imageOutputSpec,
  listBaseCacheInputFiles,
  planLocalBuildkitCache,
  resolveActiveCacheDir,
  STAMP_FILENAME,
  stampExportedCache,
} from './buildkit-local-cache.mjs'

function makeFixtureRepo() {
  const root = mkdtempSync(join(tmpdir(), 'nessie-bk-cache-repo-'))
  const write = (rel, content) => {
    const full = join(root, rel)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  write('package.json', '{"name":"root"}')
  write('pnpm-lock.yaml', 'lockfileVersion: 9.0')
  write('pnpm-workspace.yaml', 'packages:\n  - api\n  - admin\n  - web')
  write('scripts/with-private-package-tokens.sh', '#!/bin/sh\nexec "$@"')
  write('api/package.json', '{"name":"@nessie/api"}')
  write('api/patches/zod@4.patch', 'patch-content')
  write('api/prisma/schema.prisma', 'datasource db { provider = "postgresql" }')
  write('api/src/index.ts', 'export const version = 1')
  write('admin/package.json', '{"name":"@nessie/admin"}')
  write('admin/src/App.tsx', 'export const App = () => null')
  write('web/package.json', '{"name":"@nessie/web"}')
  write('web/src/main.tsx', 'export const main = 1')
  write('infrastructure/docker/Dockerfile.app', 'FROM node:22-trixie-slim')
  write('infrastructure/docker/Dockerfile.admin', 'FROM node:22-slim')
  write('infrastructure/docker/Dockerfile.web', 'FROM node:22-slim')
  write('infrastructure/docker/admin-nginx.conf', 'server {}')
  write('infrastructure/docker/web-nginx.conf', 'server {}')
  write('infrastructure/docker/publish-admin-archive.sh', '#!/bin/sh')
  write('infrastructure/docker/number-admin-release.sh', '#!/bin/sh')
  write('infrastructure/docker/native-links/app-aasa.json', '{}')
  return { root, write }
}

test('base cache key ignores source-only edits and invalidates on dependency, schema, or Dockerfile edits', () => {
  const { root, write } = makeFixtureRepo()
  try {
    const app1 = computeBaseCacheKey({ imageName: 'app', repoRoot: root })
    const admin1 = computeBaseCacheKey({ imageName: 'admin', repoRoot: root })
    const web1 = computeBaseCacheKey({ imageName: 'web', repoRoot: root })

    // Source-only changes never bust any image's base-layer cache key.
    write('api/src/index.ts', 'export const version = 2')
    write('admin/src/App.tsx', 'export const App = () => "changed"')
    write('web/src/main.tsx', 'export const main = 2')
    assert.equal(computeBaseCacheKey({ imageName: 'app', repoRoot: root }), app1)
    assert.equal(computeBaseCacheKey({ imageName: 'admin', repoRoot: root }), admin1)
    assert.equal(computeBaseCacheKey({ imageName: 'web', repoRoot: root }), web1)

    // Prisma schema change invalidates app and admin, but not web.
    write('api/prisma/schema.prisma', 'datasource db { provider = "postgresql" }\nmodel Foo { id Int @id }')
    assert.notEqual(computeBaseCacheKey({ imageName: 'app', repoRoot: root }), app1)
    assert.notEqual(computeBaseCacheKey({ imageName: 'admin', repoRoot: root }), admin1)
    assert.equal(computeBaseCacheKey({ imageName: 'web', repoRoot: root }), web1)

    // Admin nginx config change invalidates only admin.
    const admin2 = computeBaseCacheKey({ imageName: 'admin', repoRoot: root })
    const app2 = computeBaseCacheKey({ imageName: 'app', repoRoot: root })
    write('infrastructure/docker/admin-nginx.conf', 'server { listen 80; }')
    assert.notEqual(computeBaseCacheKey({ imageName: 'admin', repoRoot: root }), admin2)
    assert.equal(computeBaseCacheKey({ imageName: 'app', repoRoot: root }), app2)
    assert.equal(computeBaseCacheKey({ imageName: 'web', repoRoot: root }), web1)

    // Lockfile change invalidates all three images.
    const admin3 = computeBaseCacheKey({ imageName: 'admin', repoRoot: root })
    write('pnpm-lock.yaml', 'lockfileVersion: 9.0\nimporters: {}')
    assert.notEqual(computeBaseCacheKey({ imageName: 'app', repoRoot: root }), app2)
    assert.notEqual(computeBaseCacheKey({ imageName: 'admin', repoRoot: root }), admin3)
    assert.notEqual(computeBaseCacheKey({ imageName: 'web', repoRoot: root }), web1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('planLocalBuildkitCache refreshes cold or unstamped caches and skips cache-to on stamped warm hits', () => {
  const { root } = makeFixtureRepo()
  const cacheRoot = mkdtempSync(join(tmpdir(), 'nessie-bk-cache-store-'))
  try {
    // 1. Cold cache: no cache_from, exports uncompressed cache for admin, gzip-1 for app.
    const coldAdmin = planLocalBuildkitCache({
      imageName: 'admin',
      cacheRoot,
      repoRoot: root,
      imageDestination: '/tmp/image.tar',
    })
    assert.equal(coldAdmin.cacheHit, false)
    assert.equal(coldAdmin.cacheFrom, '')
    assert.match(coldAdmin.cacheTo, /^type=local,dest=.*buildx-admin-new-.*,mode=max,compression=uncompressed,force-compression=true,ignore-error=true$/)
    assert.equal(coldAdmin.imageOutput, 'type=docker,dest=/tmp/image.tar,compression=gzip,compression-level=1,force-compression=true')

    const coldApp = planLocalBuildkitCache({
      imageName: 'app',
      cacheRoot,
      repoRoot: root,
      imageDestination: '/tmp/image.tar',
    })
    assert.match(coldApp.cacheTo, /^type=local,dest=.*buildx-app-new-.*,mode=max,compression=gzip,compression-level=1,ignore-error=true$/)
    assert.equal(coldApp.imageOutput, 'type=docker,dest=/tmp/image.tar,compression=gzip,compression-level=1')

    // 2. Legacy unstamped cache: keeps cache_from (no cold rebuild), still refreshes once to stamp + upgrade format.
    const legacyAdminDir = join(cacheRoot, 'buildx-admin')
    writeFileSync(join(legacyAdminDir, 'index.json'), '{"manifests":[]}')
    const legacyPlan = planLocalBuildkitCache({ imageName: 'admin', cacheRoot, repoRoot: root })
    assert.equal(legacyPlan.cacheHit, false)
    assert.equal(legacyPlan.cacheFrom, `type=local,src=${legacyAdminDir}`)
    assert.ok(legacyPlan.exportDirectory)

    // 3. Stamped export requires index.json before writing stamp.
    assert.equal(stampExportedCache({ exportDir: legacyPlan.exportDirectory, baseKey: legacyPlan.baseKey }), false)
    writeFileSync(join(legacyPlan.exportDirectory, 'index.json'), '{"manifests":[]}')
    assert.equal(stampExportedCache({ exportDir: legacyPlan.exportDirectory, baseKey: legacyPlan.baseKey }), true)
    assert.equal(readFileSync(join(legacyPlan.exportDirectory, STAMP_FILENAME), 'utf8').trim(), legacyPlan.baseKey)

    // 4. PR #108 `$cacheDir/current` layout with matching stamp: warm hit skips cache-to and exportDirectory.
    const currentDir = join(legacyAdminDir, 'current')
    mkdirSync(currentDir, { recursive: true })
    writeFileSync(join(currentDir, 'index.json'), '{"manifests":[]}')
    writeFileSync(join(currentDir, STAMP_FILENAME), `${legacyPlan.baseKey}\n`)
    assert.equal(resolveActiveCacheDir(legacyAdminDir), currentDir)

    const warmPlan = planLocalBuildkitCache({ imageName: 'admin', cacheRoot, repoRoot: root })
    assert.equal(warmPlan.cacheHit, true)
    assert.equal(warmPlan.cacheFrom, `type=local,src=${currentDir}`)
    assert.equal(warmPlan.cacheTo, '')
    assert.equal(warmPlan.exportDirectory, '')
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(cacheRoot, { recursive: true, force: true })
  }
})

test('CLI prepare and output-spec emit GitHub Actions outputs and rejects invalid image names', () => {
  const { root } = makeFixtureRepo()
  const cacheRoot = mkdtempSync(join(tmpdir(), 'nessie-bk-cache-cli-'))
  const ghOut = join(cacheRoot, 'github-output.txt')
  try {
    execFileSync(
      process.execPath,
      [
        join(process.cwd(), 'scripts', 'buildkit-local-cache.mjs'),
        'prepare',
        'web',
        cacheRoot,
        '/tmp/web.tar',
      ],
      { cwd: root, env: { ...process.env, GITHUB_OUTPUT: ghOut }, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const lines = Object.fromEntries(
      readFileSync(ghOut, 'utf8').trim().split('\n').map((line) => {
        const idx = line.indexOf('=')
        return [line.slice(0, idx), line.slice(idx + 1)]
      }),
    )
    assert.equal(lines.cache_hit, 'false')
    assert.ok(existsSync(lines.export_directory))
    assert.equal(lines.image_output, imageOutputSpec('web', '/tmp/web.tar'))
    assert.throws(() => imageOutputSpec('invalid', '/tmp/x.tar'), /Unsupported production image/)
    assert.ok(listBaseCacheInputFiles('admin', root).includes('api/prisma/schema.prisma'))
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(cacheRoot, { recursive: true, force: true })
  }
})
