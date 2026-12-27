import { useState } from 'react'
import { View } from 'react-native'
import {
  NessieBottomBar, NessieButton, NessieErrorState, NessieFormField, NessiePageHeader, NessiePageMargin,
  NessieTextField, space,
} from '@nessie/mobile-ui/shell'
import type { SessionOutcome } from '../../contract'
import { problemText, signInCopy, type SignInCopy } from '../copy'
import { looksLikeEmail } from '../password'
import { problemOf } from '../problems'
import { EntryFrame } from './EntryFrame'
import type { EntryScreenProps } from './EntryOverlay'

type Field = 'email' | 'displayName' | 'password' | 'token'
const FIELDS: readonly Field[] = ['email', 'displayName', 'password', 'token']
const PASSWORD_LENGTH = 8

/** The first account of an empty installation. The server's own setup address carries the token. */
export function FirstRunScreen({ core, entrance, locale, presentation, report, token }: EntryScreenProps & {
  token: string
}) {
  const copy = signInCopy(locale)
  const words = copy.firstRun
  const [values, setValues] = useState<Record<Field, string>>({ email: '', displayName: '', password: '', token })
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (): Promise<void> => {
    const wrong = check(values, words)
    setErrors(wrong)
    if (busy || Object.keys(wrong).length > 0) return
    setBusy(true)
    setError(null)
    try {
      const outcome = await core.store.bootstrap({
        bootstrapToken: values.token.trim(), displayName: values.displayName.trim(), email: values.email.trim(),
        password: values.password,
      })
      if (outcome.kind !== 'signed-in') setError(refusal(outcome, copy))
    } catch (failure) {
      report(failure)
      setError(words.failed)
    } finally { setBusy(false) }
  }
  return (
    <EntryFrame presentation={presentation} locale={locale} title={words.eyebrow}
      onClose={busy ? undefined : () => entrance.close()}
      bottomBar={(
        <NessieBottomBar>
          <NessieButton fullWidth variant="primary" title={words.create} isLoading={busy}
            onPress={() => { void submit() }} />
        </NessieBottomBar>
      )}>
      <NessiePageHeader title={words.title} subtitle={words.detail} />
      {error !== null && <NessieErrorState layout="inline" message={error} />}
      <NessiePageMargin>
        <View style={{ gap: space.s16 }}>
          {FIELDS.map(field => (
            <NessieFormField key={field} isRequired label={words[field]} error={errors[field]}>
              <NessieTextField placeholder={words[field]} value={values[field]} hasError={errors[field] !== undefined}
                disabled={busy} isSecure={field === 'password'} autoCorrect={false}
                autoCapitalize={field === 'displayName' ? 'words' : 'none'}
                keyboardType={field === 'email' ? 'email-address' : 'default'}
                autoComplete={field === 'email' ? 'email' : field === 'displayName' ? 'name'
                  : field === 'password' ? 'new-password' : 'off'}
                onChangeText={next => {
                  setValues(current => ({ ...current, [field]: next }))
                  setErrors(({ [field]: _cleared, ...rest }) => rest)
                }} />
            </NessieFormField>
          ))}
        </View>
      </NessiePageMargin>
    </EntryFrame>
  )
}

const check = (
  values: Record<Field, string>, words: SignInCopy['firstRun'],
): Partial<Record<Field, string>> => {
  const wrong: Partial<Record<Field, string>> = {}
  for (const field of FIELDS) if (!values[field].trim()) wrong[field] = words.required
  if (!wrong.email && !looksLikeEmail(values.email)) wrong.email = words.invalidEmail
  if (!wrong.password && values.password.length < PASSWORD_LENGTH) wrong.password = words.passwordShort
  return wrong
}

const refusal = (outcome: Exclude<SessionOutcome, { kind: 'signed-in' }>, copy: SignInCopy): string => {
  const code = 'code' in outcome ? outcome.code : undefined
  if (code === 'TOKEN_INVALID') return copy.firstRun.tokenRefused
  if (code === 'BOOTSTRAP_DISABLED') return copy.firstRun.done
  const problem = problemOf(outcome)
  return problem.reason === 'failed' ? copy.firstRun.failed : problemText(copy, problem)
}
