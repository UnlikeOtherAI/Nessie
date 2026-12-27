// Pieces the remote-executors page sections share: a paragraph, a table and
// the commands and paths that sit inside sentences. Those are spelled the
// same in every language, so the catalog places them by tag.
import type { ReactNode } from 'react'

import { LocalLink } from '../../i18n/paths'
import { Rich } from '../../i18n/rich'

const literal = (text: string) => () => <code>{text}</code>

export const tags: Record<string, (children: ReactNode) => ReactNode> = {
  development: (children) => <LocalLink to="/docs/development">{children}</LocalLink>,
  download: (children) => <LocalLink to="/download">{children}</LocalLink>,
  localModels: (children) => <LocalLink to="/docs/local-models">{children}</LocalLink>,
  linuxLog: literal('journalctl --user -u nessie-executor@<executorId>'),
  linuxState: literal('~/.local/state/nessie-executor/'),
  macLog: literal('~/Library/Logs/NessieExecutor/<executorId>.log'),
  setup: (children) => <LocalLink to="/docs/executor-setup">{children}</LocalLink>,
  recovery: (children) => <LocalLink to="/docs/executor-setup#connection-recovery">{children}</LocalLink>,
  windowsLog: literal('%ProgramData%\\Nessie Executor\\logs\\service.log'),
  windowsState: literal('%ProgramData%\\Nessie Executor'),
}

export const Para = ({ text }: { text: string }) => (
  <p><Rich tags={tags} text={text} /></p>
)

export const Code = ({ children }: { children: string }) => (
  <pre><code>{children}</code></pre>
)

/** A table whose header cells are plain words and whose body cells are rich text or ready nodes. */
export const Table = ({ headers, rows }: { headers: readonly string[]; rows: readonly (readonly ReactNode[])[] }) => (
  <table>
    <thead>
      <tr>
        {headers.map((header) => <th key={header}>{header}</th>)}
      </tr>
    </thead>
    <tbody>
      {rows.map((cells, row) => (
        <tr key={row}>
          {cells.map((cell, column) => (
            <td key={column}>{typeof cell === 'string' ? <Rich tags={tags} text={cell} /> : cell}</td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
)
