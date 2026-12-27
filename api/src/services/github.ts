// Minimal GitHub REST client for the Feedback section: create an issue in a
// repo. Uses the SSRF-pinned safeFetch transport with strict path-segment checks.
import { safeFetch } from '@nessie/runtime'

const GITHUB_SLUG = /^[A-Za-z0-9._-]{1,100}$/
const GITHUB_ISSUE_TIMEOUT_MS = 15_000

const assertGithubSlug = (label: string, value: string): void => {
  if (!GITHUB_SLUG.test(value) || value === '.' || value === '..' || value.includes('..')) {
    throw new Error(`Invalid GitHub ${label}`)
  }
}

export type CreateGithubIssueInput = {
  token: string
  owner: string
  repo: string
  title: string
  body: string
}

export type GithubIssue = {
  number: number
  htmlUrl: string
}

export const createGithubIssue = async (
  input: CreateGithubIssueInput,
  fetchImpl: typeof safeFetch = safeFetch,
): Promise<GithubIssue> => {
  const { token, owner, repo, title, body } = input
  assertGithubSlug('owner', owner)
  assertGithubSlug('repository', repo)

  const response = await fetchImpl(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`,
    {
      method: 'POST',
      signal: AbortSignal.timeout(GITHUB_ISSUE_TIMEOUT_MS),
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'user-agent': 'nessie-feedback',
        'x-github-api-version': '2022-11-28',
      },
      body: JSON.stringify({ title, body }),
    },
    { maxRedirects: 0 },
  )

  if (!response.ok) {
    const text = (await response.text().catch(() => '')).slice(0, 512)
    throw new Error(`GitHub issue creation failed (${response.status}): ${text}`)
  }

  const payload = (await response.json()) as { number?: number; html_url?: string }
  // Defensive: only trust a numeric id and an https URL (the URL is later
  // rendered as an <a href>). GitHub always returns https://github.com/… here.
  if (
    typeof payload.number !== 'number'
    || typeof payload.html_url !== 'string'
    || !payload.html_url.startsWith('https://')
  ) {
    throw new Error('GitHub issue creation returned an unexpected response')
  }
  return { number: payload.number, htmlUrl: payload.html_url }
}
