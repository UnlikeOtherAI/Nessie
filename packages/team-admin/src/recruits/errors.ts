/**
 * A hire or setup read refused, with its status. Something the caller may not
 * see — an unknown recruit, another team's agent — is a 404, never a 403.
 */
const STATUS_BY_CODE = {
  AGENT_NOT_FOUND: 404,
  /** The recruit's job does not need this access, so it has no row to grant. */
  RECRUIT_ACCESS_NOT_DECLARED: 404,
  /** This person could not grant the access by hand, so the setup row cannot either. */
  RECRUIT_ACCESS_REFUSED: 403,
  /** What the access needs is not on this server: email, for an agent's own mailbox. */
  RECRUIT_ACCESS_UNAVAILABLE: 409,
  RECRUIT_HIRE_REFUSED: 403,
  RECRUIT_NAME_TAKEN: 409,
  RECRUIT_NOT_FOUND: 404,
  RECRUIT_UNAVAILABLE: 409,
} as const

export type NessieRecruitErrorCode = keyof typeof STATUS_BY_CODE

export class NessieRecruitError extends Error {
  override readonly name = 'NessieRecruitError'
  readonly statusCode: number

  constructor(public readonly code: NessieRecruitErrorCode, message: string) {
    super(message)
    this.statusCode = STATUS_BY_CODE[code]
  }
}
