// Re-save an unchanged image from a trusted successful main baseline. Only the
// revision metadata changes; deployment keeps its exact-SHA artifact contract.
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const COMMIT = /^[a-f0-9]{40}$/

export function reuseImage({ name, sha, base, runId, repository, archive }, { gh, docker }) {
  if (!['app', 'admin', 'web'].includes(name) || !COMMIT.test(sha ?? '')
    || !COMMIT.test(base ?? '') || !/^\d+$/.test(runId ?? '')
    || !/^[\w.-]+\/[\w.-]+$/.test(repository ?? '') || !archive) {
    throw new Error('Invalid unchanged image identity')
  }
  const artifacts = JSON.parse(gh(['api', `repos/${repository}/actions/runs/${runId}/artifacts?per_page=100`]))
  if (!artifacts.artifacts.some((item) => item.name === `production-image-${name}` && !item.expired)) {
    return false // Retention removed it: this CI run must build a fresh image.
  }
  const directory = mkdtempSync(join(tmpdir(), 'nessie-image-reuse-'))
  try {
    gh(['run', 'download', runId, '--repo', repository, '--name', `production-image-${name}`,
      '--dir', directory])
    docker(['load', '--input', join(directory, 'image.tar')])
    const source = `nessie-ci-${name}:${base}`
    const [image] = JSON.parse(docker(['image', 'inspect', source]))
    if (image?.Config?.Labels?.['org.opencontainers.image.revision'] !== base) {
      throw new Error('Unchanged CI image revision does not match the verified baseline')
    }
    // A metadata-only Docker build: no source checkout, install or compiler.
    docker(['build', '--pull=false', '--tag', `nessie-ci-${name}:${sha}`, '-'],
      `FROM ${source}\nLABEL org.opencontainers.image.revision=${sha}\n`)
    docker(['save', '--output', archive, `nessie-ci-${name}:${sha}`])
    return true
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const reused = reuseImage({
    name: process.env.IMAGE_NAME, sha: process.env.GITHUB_SHA,
    base: process.env.IMAGE_BASE, runId: process.env.IMAGE_BASE_RUN_ID,
    repository: process.env.GITHUB_REPOSITORY, archive: process.env.IMAGE_ARCHIVE,
  }, {
    gh: (args) => execFileSync('gh', args, { encoding: 'utf8' }),
    docker: (args, input) => {
      const result = spawnSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] })
      if (result.error || result.status !== 0) throw new Error(`docker ${args[0]} failed`)
      return result.stdout
    },
  })
  appendFileSync(process.env.GITHUB_OUTPUT, `reused=${reused}\n`)
  console.log(reused ? 'Reused verified unchanged image; updated revision metadata only'
    : 'Verified baseline artifact unavailable; rebuilding this image')
}
