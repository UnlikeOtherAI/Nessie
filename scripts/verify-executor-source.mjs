import { verifyExecutorSource } from './executor-source.mjs'

try {
  console.log(`Public executor source: ${verifyExecutorSource()}`)
} catch (error) {
  console.error(`${error.message}\nRun git submodule update --init --recursive, or stage the intended executor pin.`)
  process.exitCode = 1
}
