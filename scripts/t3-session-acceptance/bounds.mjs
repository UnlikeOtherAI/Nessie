// Errors are fixed classifications. Never interpolate source IDs or upstream errors.
export function requireObservation(condition, code) {
  if (!condition) throw new Error(code);
}

export function createReadBudget({ signal, maxBytes = 16 * 1024 * 1024,
  maxPages = 1000, timeoutMs = 45000 } = {}) {
  requireObservation(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= 16 * 1024 * 1024
    && Number.isSafeInteger(maxPages) && maxPages > 0 && maxPages <= 1000
    && Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 45000, 'invalid-bounds');
  const deadline = AbortSignal.timeout(timeoutMs);
  const boundedSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let bytes = 0;
  let pages = 0;
  return {
    signal: boundedSignal,
    maxBytes,
    check() { requireObservation(!boundedSignal.aborted, 'read-time-bound'); },
    async read(operation) {
      this.check();
      requireObservation(++pages <= maxPages, 'read-page-bound');
      let abort;
      const cancelled = new Promise((_, reject) => {
        abort = () => reject(new Error('read-time-bound'));
        boundedSignal.addEventListener('abort', abort, { once: true });
      });
      try {
        // The producer must also enforce the signal and byte bound before allocation.
        const value = await Promise.race([Promise.resolve().then(() => operation({
          signal: boundedSignal, maxBytes: maxBytes - bytes,
        })), cancelled]);
        this.check();
        bytes += Buffer.byteLength(JSON.stringify(value), 'utf8');
        requireObservation(bytes <= maxBytes, 'read-byte-bound');
        return value;
      } finally { boundedSignal.removeEventListener('abort', abort); }
    },
  };
}
