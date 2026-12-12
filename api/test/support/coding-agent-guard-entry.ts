import { AGENT_GUARD_COMMAND, runCodingAgentGuard } from '../../../executor/src/coding-session/agent-guard.js'

// Exercise the real guard without loading the unrelated CLI commands in its child process.
if (process.argv.length !== 3 || process.argv[2] !== AGENT_GUARD_COMMAND) {
  throw new Error('Expected the coding session agent guard command')
}
process.env.NESSIE_COMPUTER_DEBUG = '1'
await runCodingAgentGuard()
