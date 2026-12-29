import { requestUrl } from './request-url'

// Keep the synthetic session and all API traffic inside the fixture. Vite
// serves the same-origin locale catalogues that initializeLocalization reads.
export const installAgentFixtureFetch = (answer: (url: URL, init?: RequestInit) => Promise<Response>) => {
  const fetchLocal = window.fetch.bind(window)
  window.fetch = (input, init) => {
    const url = new URL(requestUrl(input), location.origin)
    if (url.origin === location.origin && !url.pathname.startsWith('/api/')) return fetchLocal(input, init)
    return answer(url, init)
  }
}
