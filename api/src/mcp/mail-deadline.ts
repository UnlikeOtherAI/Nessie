/** Stop waiting even when a credential refresh or database driver cannot cancel its I/O. */
export const withinMailDeadline = <T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> => {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    Promise.resolve().then(() => {
      signal.throwIfAborted()
      return work()
    }).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}
