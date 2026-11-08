import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { runReadJourneys } from './journeys.mjs';
import { compareThreeSources } from './three-source.mjs';
import { createReadBudget } from './bounds.mjs';

// Explicit reviewed composition only. Importing a module is code execution;
// the operator reviews its provenance and producers before supplying this path.
// No implicit discovery, credentials, source copies or provider mutations.
let deadline;
try {
  if (!process.argv[2]) {
    console.log(JSON.stringify({ status: 'blocked', blockers: ['missing-journey-bindings'] }));
    process.exitCode = 2;
  } else {
    deadline = setTimeout(() => {
      console.log(JSON.stringify({ status: 'blocked', blockers: ['journey-time-bound'] }));
      process.exit(2);
    }, 45000);
    const budget = createReadBudget();
    const adapter = await import(pathToFileURL(resolve(process.argv[2])).href);
    // Functions stay in-process; never serialize a lease or admission callback.
    const bindings = await adapter.openReadJourneys({ signal: budget.signal, maxBytes: budget.maxBytes });
    let report;
    try {
      const reads = await runReadJourneys(bindings, { signal: budget.signal });
      const originals = await budget.read(bounds => adapter.readIndependentSources(bounds));
      const target = await budget.read(bounds => adapter.readNessieSourceFilters(bounds));
      const sources = compareThreeSources(originals, target);
      const blocked = reads.status === 'blocked' || sources.status === 'blocked';
      const different = reads.status === 'different' || sources.status === 'different';
      report = { status: blocked ? 'blocked' : different ? 'different' : 'observations-equal',
        reads, sources, liveParity: 'unclaimed' };
    } finally { await bindings.close(); }
    console.log(JSON.stringify(report));
    process.exitCode = report.status === 'blocked' ? 2 : report.status === 'different' ? 1 : 0;
  }
} catch {
  console.log(JSON.stringify({ status: 'blocked', blockers: ['journey-binding-failed'] }));
  process.exitCode = 2;
} finally { clearTimeout(deadline); }
