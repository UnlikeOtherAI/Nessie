/** One shell interaction owns its response listener, timeout and rejection lifetime. */
export const duringShellResponse = async (page, path, action, { method = 'GET', timeoutMs = 60_000 } = {}) => {
  let resolveResponse
  let rejectResponse
  const response = new Promise((resolve, reject) => { resolveResponse = resolve; rejectResponse = reject })
  const onResponse = (value) => {
    if (new URL(value.url()).pathname !== path || value.request().method() !== method) return
    page.off('response', onResponse)
    value.finished().then((failure) => {
      if (failure) rejectResponse(failure)
      else resolveResponse(value)
    }, rejectResponse)
  }
  const onClose = () => rejectResponse(new Error(`Page closed before ${method} ${path}`))
  const timer = setTimeout(() => rejectResponse(new Error(`No ${method} ${path} response in ${timeoutMs}ms`)), timeoutMs)
  page.on('response', onResponse)
  page.on('close', onClose)
  // Attach both handlers before the action starts. An absent control must fail
  // this cell, not leave a response timeout that terminates the whole runner.
  const operation = Promise.resolve().then(action)
  try {
    const [received] = await Promise.all([response, operation])
    return received
  } finally {
    clearTimeout(timer)
    page.off('response', onResponse)
    page.off('close', onClose)
    rejectResponse(new Error(`Interaction ended before ${method} ${path}`))
    await Promise.allSettled([response])
  }
}
