// Transport injection permits the existing authorized T3 tools; no credential discovery.
// This is a catalog baseline, NEVER a retained-session parity verdict.
export function createInventoryProbe(call) {
  const canonical = (value) => JSON.stringify(value, function (_key, item) {
    return item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item;
  });
  const unpack = (result) => {
    if (result?.isError) throw new Error('source-read-refused');
    return result.structuredContent ?? JSON.parse(result.content.find((v) => v.type === 'text').text);
  };
  async function pass(environmentId, maxPages, maxBytes, deadline) {
    const rows = [];
    const seen = new Set();
    let cursor = 0;
    let total;
    let bytes = 0;
    for (let pages = 1; pages <= maxPages; pages++) {
      if (Date.now() > deadline) throw new Error('source-time-bound');
      const page = unpack(await call('t3_thread_list', {
        environmentId, allProjects: true, includeSubagents: true, limit: 100, cursor,
      }));
      if (Date.now() > deadline) throw new Error('source-time-bound');
      if (!Array.isArray(page.threads) || page.threads.length > 100
        || !Number.isSafeInteger(page.total) || page.total < 0) {
        throw new Error('source-shape');
      }
      total ??= page.total;
      if (page.total !== total) throw new Error('source-changing');
      bytes += JSON.stringify(page).length * 2;
      if (bytes > maxBytes) throw new Error('source-byte-bound');
      for (const row of page.threads) {
        if (typeof row.threadId !== 'string' || !row.threadId) throw new Error('source-identity');
        if (seen.has(row.threadId)) throw new Error('source-duplicate');
        seen.add(row.threadId);
        rows.push(row);
      }
      if (page.nextCursor === null) {
        if (rows.length !== total) throw new Error('source-coverage');
        return { rows, pages, total };
      }
      if (!Number.isSafeInteger(page.nextCursor) || page.nextCursor !== cursor + page.threads.length
        || page.nextCursor <= cursor || !page.threads.length) {
        throw new Error('source-cursor');
      }
      cursor = page.nextCursor;
    }
    throw new Error('source-page-bound');
  }
  return async function inventory(environmentId, {
    attempts = 3, maxPages = 1000, maxBytes = 16 * 1024 * 1024, timeoutMs = 45000,
  } = {}) {
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 3
      || !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 1000
      || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 16 * 1024 * 1024
      || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 45000) {
      throw new Error('invalid-bounds');
    }
    const deadline = Date.now() + timeoutMs;
    const environment = unpack(await call('t3_environment_read', { environmentId }));
    if (environment.environmentId !== environmentId) throw new Error('wrong-machine');
    let failure = 'source-changing';
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const before = await pass(environmentId, maxPages, maxBytes, deadline);
        const after = await pass(environmentId, maxPages, maxBytes, deadline);
        if (canonical(before.rows) !== canonical(after.rows)) continue;
        return {
          // Keep rows in the authorized caller's memory; only summary is safe for logs.
          rows: after.rows,
          summary: {
            status: 'stable-visible-catalog-only', attempts: attempt, pages: after.pages,
            threads: after.total, settled: after.rows.filter((v) => v.settled).length,
            nested: after.rows.filter((v) => v.parentThreadId !== null).length,
            serverVersion: environment.serverVersion, completeRetainedCoverage: false,
            snapshotWatermark: false, parity: 'unclaimed',
          },
        };
      } catch (error) {
        if (!['source-changing', 'source-duplicate', 'source-coverage'].includes(error.message)) throw error;
        failure = error.message;
      }
    }
    throw new Error(failure);
  };
}
