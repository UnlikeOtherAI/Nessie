import { isDeepStrictEqual as equal } from 'node:util';
import { createReadBudget, requireObservation as need } from './bounds.mjs';
import { upstreamRevision } from './compare.mjs';

export const readCallerSurfaces = Object.freeze(['api', 'webmcp', 'internal-mcp', 'external-mcp']);

// Each adapter is createOriginalReadAdapter over a DIFFERENT actual admitted
// caller, including the independently captured baseline. Never route source and
// target to the same capture or count fixture callbacks as a live execution.
// The manifest comes from the complete admitted retained catalog, not search,
// Home, MCP t3_thread_list or the union of their possibly incomplete results.
export async function runReadJourneys({ source, targets, manifest }, options) {
  const budget = createReadBudget(options);
  const mismatches = {};
  let observations = 0;
  const add = category => { mismatches[category] = (mismatches[category] ?? 0) + 1; };
  try {
    need(manifest?.complete === true && Array.isArray(manifest.threads), 'missing-retained-manifest');
    need(manifest.watermark?.generation && Number.isSafeInteger(manifest.watermark.sequence), 'missing-source-watermark');
    need(manifest.watermark.sequence >= 0, 'invalid-source-watermark');
    need(manifest.upstreamRevision === upstreamRevision && manifest.privacyRevision, 'unqualified-read-contract');
    need(equal(Object.keys(targets), readCallerSurfaces), 'missing-read-caller-surface');
    const identities = new Set();
    for (const thread of manifest.threads) {
      need(typeof thread.threadId === 'string' && thread.threadId.length > 0
        && typeof thread.deleted === 'boolean', 'invalid-retained-identity');
      need(!identities.has(thread.threadId), 'duplicate-retained-identity');
      identities.add(thread.threadId);
    }
    for (const target of Object.values(targets)) {
      need(source && target && source !== target && source.producer && target.producer
        && source.producer !== target.producer && source.reader !== target.reader, 'independent-producers-required');
      for (const producer of [source, target]) {
        need(producer.upstreamRevision === upstreamRevision
          && producer.privacyRevision === manifest.privacyRevision, 'unqualified-read-contract');
        need(equal(producer.watermark, manifest.watermark), 'different-source-watermarks');
        need(Number.isSafeInteger(producer.snapshotSequence) && producer.snapshotSequence >= 0,
          'missing-local-snapshot-sequence');
        need(producer.computerId === manifest.computerId && producer.environmentId === manifest.environmentId
          && producer.physicalSourceId === manifest.physicalSourceId, 'wrong-machine');
      }
      // Capture source high-water is NOT necessarily the hydrated engine's local
      // sequence. This exact wire-page journey requires matching local sequence
      // and pagination. Cross-sequence semantic equivalence needs the original
      // client reducer binding; never strip or rewrite cursors to fake it.
      need(source.snapshotSequence === target.snapshotSequence, 'original-reducer-binding-required');
    }
    async function compare(method, args) {
      const expected = await budget.read(() => source.reader[method](...args));
      for (const surface of readCallerSurfaces) {
        const actual = await budget.read(() => targets[surface].reader[method](...args));
        if (!equal(expected, actual)) add(`${surface}-${method}`);
        observations++;
      }
      // Only counters survive this iteration. Personal rows are never reported.
    }
    const sequence = source.snapshotSequence;
    const shell = await budget.read(() => source.reader.shell());
    need(shell.snapshotSequence === sequence, 'different-source-watermarks');
    for (const surface of readCallerSurfaces) {
      const actual = await budget.read(() => targets[surface].reader.shell());
      need(actual.snapshotSequence === sequence, 'different-source-watermarks');
      if (!equal(shell, actual)) add(`${surface}-shell`);
      observations++;
    }
    await compare('archive', [sequence]);
    if (shell.olderSettled) await compare('olderSettled', [{ settledAt: shell.olderSettled.before }, sequence]);
    for (const thread of manifest.threads) {
      if (thread.deleted) continue; // tombstones stay in the separate required surface comparison.
      await compare('family', [thread.threadId, sequence]);
      for (const view of ['activity', 'conversation', 'work']) {
        await compare('history', [thread.threadId, sequence, view]);
      }
    }
    return { status: Object.keys(mismatches).length ? 'different' : 'read-observations-equal',
      observations, mismatches, parity: 'unclaimed' };
  } catch {
    // No assertion diffs, exception causes, source IDs or native data in reports.
    return { status: 'blocked', blockers: ['read-journey-incomplete'], observations, mismatches, parity: 'unclaimed' };
  }
}

// This mapping must come from the production registry owner. It uses the same
// canonical operation envelope through tools/call; no invented tool names or
// direct endpoint escape. Registry discovery/authority are independently checked.
export function createToolReadTransport(callTool, bindings) {
  async function call(family, operation, input, bounds) {
    const binding = bindings[`${family}:${operation}`];
    need(binding && typeof binding.name === 'string' && binding.name.length > 0
      && binding.canonicalOperation === operation && binding.kind === 'finite'
      && typeof binding.encodeInput === 'function' && typeof binding.decodeResult === 'function',
    'missing-canonical-tool-binding');
    const result = await callTool(binding.name, binding.encodeInput(input), bounds);
    need(!result?.isError, 'tool-read-refused');
    return binding.decodeResult(result);
  }
  return {
    readHttp: (endpoint, input, bounds) => call('http', `orchestration.${endpoint}`, input, bounds),
    readRpc: (method, input, bounds) => call('rpc', method, input, bounds),
  };
}

// Locators and attribute names must be supplied by the integrated UI owner;
// none are guessed here. This function reads DOM, never a page's test-only API.
// expected is an independently captured rendered-identity observation for the
// same explicit client selection, not a second read of the Nessie DOM.
export async function runSourceFilterJourney(page, { entry, filters, dom, expected }) {
  const mismatches = [];
  try {
    need(entry && filters && dom && expected, 'missing-ui-binding');
    for (const step of entry) await page.getByRole(step.role, { name: step.name, exact: true }).click();
    for (const filter of ['all', 't3', 'codex', 'claude']) {
      const control = filters[filter];
      need(control && Array.isArray(expected[filter]), 'missing-ui-filter-binding');
      await page.getByRole(control.role, { name: control.name, exact: true }).click();
      await page.locator(dom.ready).waitFor({ state: 'visible' });
      // Read the applied filter after loading to avoid accepting the previous view.
      need(await page.locator(dom.root).getAttribute(dom.appliedFilterAttribute) === filter, 'filter-not-applied');
      const observed = [];
      for (const section of await page.locator(dom.sections).all()) {
        const groups = [];
        for (const group of await section.locator(dom.groups).all()) {
          const rows = [];
          for (const row of await group.locator(dom.rows).all()) {
            const identity = [];
            for (const attribute of dom.rowIdentityAttributes) identity.push(await row.getAttribute(attribute));
            rows.push(identity);
          }
          groups.push({ identity: await group.getAttribute(dom.groupIdentityAttribute), rows });
        }
        observed.push({ source: await section.getAttribute(dom.sourceAttribute),
          availability: await section.getAttribute(dom.availabilityAttribute), groups });
      }
      if (!equal(observed, expected[filter])) mismatches.push(filter);
    }
    return { status: mismatches.length ? 'different' : 'rendered-filter-observations-equal', mismatches,
      parity: 'unclaimed' };
  } catch {
    return { status: 'blocked', blockers: ['ui-journey-incomplete'], mismatches, parity: 'unclaimed' };
  }
}
