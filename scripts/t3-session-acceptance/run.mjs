import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { compareObservations } from './compare.mjs';

// An explicit reviewed adapter owns existing authorization and original codec reads.
// Never discover credentials, open databases, or create sessions from this verifier.
const adapterPath = process.argv[2];
let deadline;
try {
  if (!adapterPath) {
    console.log(JSON.stringify(compareObservations(null, null)));
    process.exitCode = 2;
  } else {
    deadline = setTimeout(() => {
      console.log(JSON.stringify({ status: 'blocked', blockers: ['producer-time-bound'] }));
      process.exit(2);
    }, 45000);
    const bounds = { signal: AbortSignal.timeout(45000), maxBytes: 16 * 1024 * 1024 };
    const adapter = await import(pathToFileURL(resolve(adapterPath)).href);
    const source = await adapter.readSource(bounds);
    const target = await adapter.readTarget(bounds);
    if ([source, target].some((value) => JSON.stringify(value).length * 2 > bounds.maxBytes)) {
      throw new Error('producer-byte-bound');
    }
    const result = compareObservations(source, target);
    console.log(JSON.stringify(result));
    process.exitCode = result.status === 'observations-equal' ? 0 : result.status === 'different' ? 1 : 2;
  }
} catch {
  // Upstream errors may contain titles, paths, request contents or credentials.
  console.log(JSON.stringify({ status: 'blocked', blockers: ['producer-read-failed'] }));
  process.exitCode = 2;
} finally {
  clearTimeout(deadline);
}
