import { setTimeout as delay } from 'node:timers/promises'

// Retry only the observed request deadline failure. HTTP errors, malformed JSON
// and other transport errors keep their existing immediate-failure behavior.
// Every attempt reads metadata; this helper never publishes or deploys anything.
export async function githubRequest(path, {
  api = process.env.GITHUB_API_URL ?? 'https://api.github.com',
  token = process.env.GITHUB_TOKEN,
  fetchImpl = fetch,
  sleep = delay,
  timeoutSignal = AbortSignal.timeout,
} = {}) {
  if (!token) throw new Error('GITHUB_TOKEN is required to resolve the deploy gate')
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const signal = timeoutSignal(10_000)
    try {
      const response = await fetchImpl(`${api}${path}`, {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal,
      })
      if (!response.ok) throw new Error(`GitHub API ${path} returned ${response.status}`)
      // Await body consumption inside the deadline boundary too.
      return await response.json()
    } catch (error) {
      const deadlineAbortedBody = error?.name === 'AbortError'
        && signal.aborted && signal.reason?.name === 'TimeoutError'
      if (error?.name !== 'TimeoutError' && !deadlineAbortedBody) throw error
      if (attempt === 3) {
        throw new Error(`GitHub API GET ${path} timed out after 3 attempts (10000 ms each)`, { cause: error })
      }
      await sleep(attempt * 250)
    }
  }
}
