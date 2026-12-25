// node limits.mjs — the subscription's current use, as the provider reports it. Costs nothing.
import { spawn } from 'node:child_process'
import { codexBinary } from './lib.mjs'

const child = spawn(codexBinary, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'] })
const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`)
send({ id: 0, method: 'initialize', params: { clientInfo: { name: 'effort-eval', version: '1' } } })
let buffer = ''
child.stdout.on('data', (chunk) => {
  buffer += chunk
  const lines = buffer.split('\n')
  buffer = lines.pop()
  for (const line of lines) {
    const message = JSON.parse(line)
    if (message.id === 0) {
      send({ method: 'initialized' })
      send({ id: 1, method: 'account/rateLimits/read' })
    } else if (message.id === 1) {
      const { primary, secondary } = message.result.rateLimits
      console.log(JSON.stringify({ at: new Date().toISOString(), primary, secondary }))
      child.kill()
    }
  }
})
