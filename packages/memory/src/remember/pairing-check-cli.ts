import { checkRememberPairing, type RememberPairing } from './pairing-check.js'

// The deploy's memory check (`infrastructure/compose/redeploy.sh`): one line
// saying whether this Nessie and its memory service are paired, and an exit
// status the deploy acts on. 0: paired, or no memory service is configured.
// 1: the pairing is broken — something a deploy can cause and an operator must
// fix. 2: the memory service did not answer — not this deploy's doing, and it
// heals without one.
const report = (pairing: RememberPairing): { line: string; status: 0 | 1 | 2 } => {
  switch (pairing.state) {
    case 'off':
      return { line: 'memory service: none configured (NESSIE_REMEMBER_URL is not set)', status: 0 }
    case 'paired':
      return { line: `memory service: paired with ${pairing.service}`, status: 0 }
    case 'unavailable':
      return { line: `memory service: ${pairing.service} did not answer (${pairing.detail})`, status: 2 }
    case 'misconfigured':
      return { line: `memory service: ${pairing.detail}`, status: 1 }
    default:
      return { line: `memory service: not paired with ${pairing.service} (${pairing.detail})`, status: 1 }
  }
}

const { line, status } = report(await checkRememberPairing())
if (status === 0) console.log(line)
else console.error(line)
// Exit explicitly: an open connection to the memory service must not hold the deploy.
process.exit(status)
