/**
 * A mail header's "Casey <casey@acme.example>" as the two things a person
 * reads: the name, and the address in a quieter voice. A bare address is its
 * own name and has no second part.
 */
export const splitMailSender = (participant: string): { address: string | null; name: string } => {
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]*)>\s*$/u.exec(participant)
  const name = match?.[1]?.trim()
  const address = match?.[2]?.trim()
  if (name && address) return { address, name }
  return { address: null, name: address || participant.trim() }
}

/** Extracts a lowercased email address regardless of whether the header included a display name. */
export const mailSenderAddress = (participant: string | null | undefined): string => {
  if (!participant) return ''
  const parsed = splitMailSender(participant)
  return (parsed.address ?? parsed.name).trim().toLowerCase()
}
