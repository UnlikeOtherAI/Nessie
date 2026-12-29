// The list of Nessie's own MCP tool sections on the MCP page. Section ids and
// scope names are protocol identifiers, so they stay here; the catalog keys the
// words. Mirrors api/src/mcp/tool-sections.ts.
import type { Catalogs } from '../i18n/catalog'
import { Rich } from '../i18n/rich'

type Copy = Catalogs['mcp']['inbound']['sections']

type Row = {
  key: keyof Copy['rows']
  id: string
  read?: string
  change?: string
  area?: keyof Copy['areas']
}

const finance = { read: 'finance_read', change: 'finance_write', area: 'finance' } as const
const clients = { read: 'clients_read', change: 'clients_write', area: 'clients' } as const
const clientsSending = { ...clients, change: 'clients_write, clients_send' }
const documents = { read: 'documents_read', change: 'documents_write' }

const coding = { read: 'coding_sessions_read', change: 'coding_sessions_execute', area: 'computers' } as const

const rows: Row[] = [
  { key: 'projects', id: 'projects', read: 'boards_read', change: 'boards_write', area: 'projects' },
  { key: 'codeReviews', id: 'code-reviews', read: 'boards_read', change: 'boards_write', area: 'projects' },
  { key: 'documents', id: 'documents', ...documents },
  { key: 'spreadsheets', id: 'spreadsheets', ...documents },
  { key: 'tables', id: 'tables', ...documents },
  { key: 'mail', id: 'mail', read: 'mail_read', change: 'mail_write, mail_send', area: 'clients' },
  { key: 'channelsInbox', id: 'channels-inbox', read: 'channels_read', change: 'channels_write' },
  { key: 'calendar', id: 'calendar', read: 'calendar_read', change: 'calendar_write', area: 'clients' },
  { key: 'clientsInbox', id: 'clients-inbox', ...clientsSending },
  { key: 'clientsOutbox', id: 'clients-outbox', ...clientsSending },
  { key: 'clientsSignatures', id: 'clients-signatures', ...clients },
  { key: 'clientsContacts', id: 'clients-contacts', ...clients },
  { key: 'clientsCrm', id: 'clients-crm', ...clients },
  { key: 'clientsImports', id: 'clients-imports', ...clients },
  { key: 'clientsFollowups', id: 'clients-followups', ...clients },
  { key: 'clientsOutreach', id: 'clients-outreach', ...clientsSending },
  { key: 'clientsNewsletters', id: 'clients-newsletters', ...clientsSending },
  { key: 'clientsForms', id: 'clients-forms', ...clientsSending },
  { key: 'clientsChannels', id: 'clients-channels', ...clients },
  { key: 'clientsPhone', id: 'clients-phone', ...clientsSending },
  { key: 'financeCash', id: 'finance-cash', ...finance },
  { key: 'financeBilling', id: 'finance-billing', ...finance },
  { key: 'financePayables', id: 'finance-payables', ...finance },
  { key: 'financeLedger', id: 'finance-ledger', ...finance },
  { key: 'financeReports', id: 'finance-reports', ...finance },
  { key: 'approvals', id: 'approvals', read: 'approvals_read', change: 'approvals_write' },
  { key: 'agents', id: 'agents', read: 'agents_read', change: 'agents_write', area: 'admin' },
  { key: 'builds', id: 'builds', read: 'coding_sessions_read', area: 'computers' },
  { key: 'devWork', id: 'dev-work', ...coding },
  { key: 'computers', id: 'computers', ...coding },
  { key: 'codingSessions', id: 'coding-sessions', ...coding },
  { key: 'website', id: 'website', read: 'website_tools', change: 'website_tools', area: 'admin' },
  { key: 'team', id: 'team' },
]

export const McpToolSections = ({ copy }: { copy: Copy }) => (
  <>
    <h3 id="tool-sections">{copy.heading}</h3>
    <p><Rich text={copy.intro} /></p>
    <ul>
      {copy.discovery.map((item) => (
        <li key={item}><Rich text={item} /></li>
      ))}
    </ul>
    <table>
      <thead>
        <tr>
          <th>{copy.columns.section}</th>
          <th>{copy.columns.covers}</th>
          <th>{copy.columns.read}</th>
          <th>{copy.columns.change}</th>
          <th>{copy.columns.needs}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}>
            <td>{copy.rows[row.key].title}<br /><code>{row.id}</code></td>
            <td><Rich text={copy.rows[row.key].covers} /></td>
            <td>{row.read ? <code>{row.read}</code> : copy.none}</td>
            <td>{row.change ? <code>{row.change}</code> : copy.none}</td>
            <td>{row.area ? copy.areas[row.area] : copy.none}</td>
          </tr>
        ))}
      </tbody>
    </table>
    <p><Rich text={copy.filing} /></p>
    <p><Rich text={copy.teamAddress} /></p>
    <p><Rich text={copy.chatgpt} /></p>
  </>
)
