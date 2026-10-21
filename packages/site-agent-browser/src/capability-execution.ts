/** An uncooperative callback cannot hold the document's serial queue after cancellation or its execution deadline. */
export const executeSiteAgentCallback = async <T>(signal: AbortSignal, callback: () => T | Promise<T>): Promise<T> => {
  let abort = () => undefined as void
  const cancelled = new Promise<never>((_resolve, reject) => {
    abort = () => reject(new Error('execution_aborted'))
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([cancelled, Promise.resolve().then(() => {
      if (signal.aborted) throw new Error('execution_aborted')
      return callback()
    })])
  } finally { signal.removeEventListener('abort', abort) }
}
