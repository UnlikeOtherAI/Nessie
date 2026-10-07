import assert from 'node:assert/strict'
import { API_URL } from '../navigation/lib/config.mjs'

export const request = async (path, { body, method = 'GET', token } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    method,
  })
  const text = await response.text()
  return { body: text ? JSON.parse(text) : null, status: response.status }
}

export const call = async (path, options) => {
  const result = await request(path, options)
  assert.ok(result.status >= 200 && result.status < 300,
    `${options?.method ?? 'GET'} ${path}: ${result.status} ${JSON.stringify(result.body).slice(0, 500)}`)
  return result.body?.data
}

export const eventually = async (check, timeout = 90_000) => {
  const until = Date.now() + timeout
  for (;;) {
    try { return await check() } catch (error) {
      if (Date.now() >= until) throw error
      await new Promise((done) => { setTimeout(done, 250) })
    }
  }
}
