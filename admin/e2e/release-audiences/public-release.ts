import { requestUrl } from '../support/request-url'

/** Published notes are static assets, so they never pass through the fixture's API client. */
export const installPublicRelease = async (retry: boolean) => {
  const files = new Map<string, string>()
  const object = async (value: unknown) => {
    const json = JSON.stringify(value)
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json))
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    files.set(`objects/${hash}.json`, json)
    return hash
  }

  const version = 'a'.repeat(64)
  const id = '2026-12-22-board-labels'
  const note = await object({
    schema: 1, audience: 'system', id, date: '2026-12-22',
    title: 'Find board labels', changes: ['Search for a label by typing part of its name.'],
  })
  const month = await object({ schema: 1, notes: [{ id, sha256: note }] })
  files.set(`notes/${version}.json`, JSON.stringify({
    schema: 1, audience: 'system', version, months: [{ month: '2026-12', sha256: month }],
  }))
  files.set('release-history.json', JSON.stringify({
    schema: 1, releases: [{ schema: 1, version, releaseVersion: '2.4.0' }],
  }))

  const failOnce = new Set(retry ? ['release-history.json', `objects/${note}.json`] : [])
  const prefix = '/.nessie-native-admin/'
  const original = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = new URL(requestUrl(input), location.origin)
    if (url.origin !== location.origin || !url.pathname.startsWith(prefix)) return original(input, init)
    const path = url.pathname.slice(prefix.length)
    init?.signal?.throwIfAborted()
    if (failOnce.delete(path)) return new Response(null, { status: 503 })
    const body = files.get(path)
    return body ? new Response(body, { headers: { 'Content-Type': 'application/json' } }) : new Response(null, { status: 404 })
  }
}
