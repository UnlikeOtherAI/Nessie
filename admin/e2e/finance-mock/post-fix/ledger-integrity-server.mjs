import { ADMIN_PORT, ADMIN_URL } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from '../implementation/business-server.mjs'

export const LEDGER_BASE = 'dd698b89b23f20b625c31f68298fd201045b7304'
export const startLedgerIntegrityServer = async base => {
  if (ADMIN_PORT !== 6843) throw new Error('Ledger integrity owns port 6843')
  const server = await startBusinessServer({ cacheName: 'ledger-integrity-' + (base ? 'before' : 'after'),
    immutableRevision: base ? LEDGER_BASE : undefined })
  try {
    const response = await fetch(ADMIN_URL + '/e2e/finance-mock/index.html')
    if (!response.ok || !(await response.text()).includes('@vite/client')) throw new Error('Fixture health failed')
    return server
  } catch (error) { await server.close(); throw error }
}
