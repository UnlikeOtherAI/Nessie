import type { TestContext } from 'node:test'

/**
 * Turns the Clients writers on for one test (`NESSIE_CLIENTS_WRITERS`,
 * docs/deployment/configuration.md) and restores the variable after it.
 * node --test runs each file in its own process and a file's tests one at a
 * time, so nothing reaches another test.
 */
export const enableClientsWriters = (t: TestContext): void => {
  const previous = process.env['NESSIE_CLIENTS_WRITERS']
  process.env['NESSIE_CLIENTS_WRITERS'] = 'on'
  t.after(() => {
    if (previous === undefined) delete process.env['NESSIE_CLIENTS_WRITERS']
    else process.env['NESSIE_CLIENTS_WRITERS'] = previous
  })
}
