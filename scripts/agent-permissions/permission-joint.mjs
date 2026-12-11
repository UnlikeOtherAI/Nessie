import { readFile } from 'node:fs/promises'
import { releasePermissionStart, summarizePermissionOverlap } from './permission-joint-measurement.mjs'

const [command, ...args] = process.argv.slice(2)
if (command === 'release' && args.length >= 3) {
  const [directory, ...fixtures] = args
  console.log(JSON.stringify(await releasePermissionStart(directory, fixtures,
    Number(process.env.NESSIE_PERMISSION_JOINT_TIMEOUT_MS ?? 90_000))))
} else if (command === 'overlap' && args.length) {
  const requireMinimum = args[0] === '--min-cases'
  const files = requireMinimum ? args.slice(2) : args
  const minimumCases = requireMinimum ? Number(args[1]) : undefined
  if (!files.length || (requireMinimum && (!Number.isSafeInteger(minimumCases) || minimumCases < 1))) {
    throw new Error('Use overlap [--min-cases N] <interval-file> [...] with a positive integer and at least one file')
  }
  const records = await Promise.all(files.map(async file => JSON.parse(await readFile(file, 'utf8'))))
  const release = records[0].release
  if (!release || records.length !== release.fixtures.length ||
      new Set(records.map(record => record.fixture)).size !== records.length ||
      records.some(record => JSON.stringify(record.release) !== JSON.stringify(release) ||
        !release.fixtures.some(fixture => fixture.fixture === record.fixture) ||
        !record.intervals.length || record.intervals.some(interval => interval.startEpochMs < release.startEpochMs))) {
    throw new Error('Expected post-release request archives from every enrolled fixture')
  }
  const summary = summarizePermissionOverlap(records.flatMap(record => record.intervals), minimumCases)
  console.log(JSON.stringify(summary))
  if (summary.reachedMinimum === false) process.exitCode = 1
} else {
  throw new Error('Use release <fresh-dir> <fixture> <fixture> [...] or overlap [--min-cases N] <interval-file> [...]')
}
