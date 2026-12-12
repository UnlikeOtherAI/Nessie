import { readFileSync } from 'node:fs'
import { decideDeployGate } from '../../../scripts/deploy-gate.mjs'

console.log(JSON.stringify(decideDeployGate(JSON.parse(readFileSync(0, 'utf8')))))
