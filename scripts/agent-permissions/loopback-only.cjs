'use strict'

// Test-process preload for synthetic permission fixtures. Apply it through
// NODE_OPTIONS so worker subprocesses install it before importing providers.
const net = require('node:net')
const { channel } = require('node:diagnostics_channel')

const refusals = channel('nessie.test.loopback.refused')
const socketConnect = net.Socket.prototype.connect
const fetchRequest = globalThis.fetch

function refuse(transport) {
  refusals.publish({ transport })
  const error = new Error('The synthetic permission fixture requires a loopback destination')
  error.code = 'ERR_NESSIE_TEST_NON_LOOPBACK'
  throw error
}

function loopbackAddress(host, family, transport) {
  if (host === undefined || host === null || String(host).toLowerCase() === 'localhost') {
    return family === 6 || family === 'IPv6' ? '::1' : '127.0.0.1'
  }
  if (host === '[::1]' || host === '::1') return '::1'
  if (net.isIP(host) === 4 && host.startsWith('127.')) return host
  return refuse(transport)
}

// Node HTTP, TLS and Undici can open a socket without using global fetch.
// Inspect the destination before calling the original connect or its DNS lookup.
net.Socket.prototype.connect = function connect(...args) {
  const [first, second, third] = Array.isArray(args[0]) ? args[0] : args
  if (first && typeof first === 'object') {
    if (first.path) return refuse('socket')
    const host = loopbackAddress(first.host, first.family, 'socket')
    return socketConnect.call(this, { ...first, host }, second)
  }
  if (typeof first !== 'number' && !(typeof first === 'string' && /^\d+$/.test(first))) return refuse('socket')
  const host = loopbackAddress(typeof second === 'string' ? second : undefined, undefined, 'socket')
  return socketConnect.call(this, { port: first, host }, typeof second === 'function' ? second : third)
}

globalThis.fetch = async function loopbackFetch(input, options) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  if (url.protocol === 'https:' || url.protocol === 'http:') loopbackAddress(url.hostname, undefined, 'fetch')
  return fetchRequest.call(this, input, options)
}

// Keep an inherited system proxy from forwarding an otherwise local request.
for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) {
  delete process.env[key]
}
Object.defineProperty(globalThis, Symbol.for('nessie.test.loopbackOnly'), { value: true })
