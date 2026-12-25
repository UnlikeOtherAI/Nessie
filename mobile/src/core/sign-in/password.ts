import type { PasswordSignIn } from '../contract'
import type { SignInCopy } from './copy'

export const looksLikeEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+$/.test(value.trim())

/** What keeps a password sign-in from being sent, by field. The password's own rules are for making an account. */
export const passwordProblems = (
  { email, password }: PasswordSignIn, words: SignInCopy['firstRun'],
): Partial<Record<keyof PasswordSignIn, string>> => ({
  ...(!email.trim() ? { email: words.required } : looksLikeEmail(email) ? {} : { email: words.invalidEmail }),
  ...(password ? {} : { password: words.required }),
})
