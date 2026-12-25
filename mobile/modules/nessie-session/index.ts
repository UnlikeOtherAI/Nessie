import { requireOptionalNativeModule } from 'expo-modules-core'

import type { AccountSlot, NessieSessionModule } from '../../src/core/contract'
import type { SecretKeep } from '../../src/core/sign-in/secrets'

/** The bridge delivers null and undefined alike, so the slot crosses it as a word. */
type SlotWord = string
type NativeSessionModule = Omit<NessieSessionModule, 'restore' | 'signOut'> & SecretKeep & {
  saveLocale(locale: string): Promise<string>
  restore(slot: SlotWord): Promise<string>
  signOut(slot: SlotWord): Promise<void>
}

const slotWord = (slot: AccountSlot): SlotWord => slot ?? 'original'

const native = requireOptionalNativeModule<NativeSessionModule>('NessieSession')

/** Null in a build that predates the module. */
export const nessieSession: NessieSessionModule | null = native && {
  configure: (options) => native.configure(options),
  restore: (slot) => native.restore(slot === undefined ? 'last' : slotWord(slot)),
  exchange: (exchange, addAccount) => native.exchange(exchange, addAccount),
  bootstrap: (input) => native.bootstrap(input),
  signInWithPassword: (input, addAccount) => native.signInWithPassword(input, addAccount),
  redeemCode: code => native.redeemCode(code),
  switchTeam: (choice) => native.switchTeam(choice),
  accounts: () => native.accounts(),
  signOut: (slot) => native.signOut(slotWord(slot)),
  addListener: (event, listener) => native.addListener(event, listener),
}

/**
 * Saves the language of the open account with the identity service and renews
 * the session on the way. JSON `SessionOutcome`, whose `me` says what was saved.
 */
export const saveSessionLocale: ((locale: string) => Promise<string>) | null =
  native && (locale => native.saveLocale(locale))

/** Beside the session, never part of it: no function here can name a session's credential. */
export const nessieSecrets: SecretKeep | null = native && {
  startSignIn: (state, record) => native.startSignIn(state, record),
  claimSignIn: state => native.claimSignIn(state),
  dropSignIn: state => native.dropSignIn(state),
  pushKey: name => native.pushKey(name),
  keepPushKey: (name, value) => native.keepPushKey(name, value),
}
