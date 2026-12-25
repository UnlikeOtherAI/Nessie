/** How a secret made on the device is written: in the characters every address and header allows. */
export const hexOf = (bytes: Uint8Array): string =>
  Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

/** What proves to the server that this app owns the push token it registers. */
export type PushKeyName = 'push-recovery-key' | 'push-ownership-proof'

/**
 * The few secrets JavaScript hands to the device to keep: `SecretKeep` in
 * `modules/nessie-session`. Native accepts these names and no others, and none
 * of them reaches the credential of a session.
 */
export type SecretKeep = {
  /** Holds one started sign-in for ten minutes. A newer one takes its place. */
  startSignIn(state: string, record: string): Promise<void>
  /** Hands the record out once, and only to the state it was started with. Null for none, or one too old. */
  claimSignIn(state: string): Promise<string | null>
  dropSignIn(state: string): Promise<void>
  pushKey(name: PushKeyName): Promise<string | null>
  keepPushKey(name: PushKeyName, value: string): Promise<void>
}
