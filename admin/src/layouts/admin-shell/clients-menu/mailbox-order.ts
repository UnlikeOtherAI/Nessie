type Mailbox = { address: string; id: string; source: string }

const alphabet = new Intl.Collator('en', { sensitivity: 'base' })
const compare = (left: string, right: string): number =>
  alphabet.compare(left, right) || (left < right ? -1 : left > right ? 1 : 0)

export const mailboxOrderId = (mailbox: Pick<Mailbox, 'id' | 'source'>): string =>
  `mailbox:${mailbox.source}:${mailbox.id}`

/** Email addresses sort by domain, then local part; names sort alphabetically. */
export const compareClientsNames = (left: string, right: string): number => {
  const parts = (value: string): [string, string] => {
    const address = value.trim().toLowerCase()
    const at = address.lastIndexOf('@')
    return at < 0 ? [address, ''] : [address.slice(at + 1), address.slice(0, at)]
  }
  const [leftDomain, leftName] = parts(left)
  const [rightDomain, rightName] = parts(right)
  return compare(leftDomain, rightDomain) || compare(leftName, rightName)
}

/** Saved ids reorder only entitled rows. New rows follow in the default order. */
export const orderMailboxes = <T extends Mailbox>(mailboxes: readonly T[], saved: readonly string[] = []): T[] => {
  const positions = new Map(saved.map((id, index) => [id, index]))
  return [...mailboxes].sort((left, right) => {
    const a = positions.get(mailboxOrderId(left)) ?? Infinity
    const b = positions.get(mailboxOrderId(right)) ?? Infinity
    return (a === b ? 0 : a < b ? -1 : 1)
      || compareClientsNames(left.address, right.address)
      || compare(mailboxOrderId(left), mailboxOrderId(right))
  })
}

export const parseMailboxOrder = (raw: string | null): string[] => {
  try {
    const value: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string'))] : []
  } catch {
    return []
  }
}
