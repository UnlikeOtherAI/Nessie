import { useState } from 'react'
import { View } from 'react-native'
import {
  NessieButton, NessieFormField, NessiePageMargin, NessieSectionHeader, NessieTextField, space,
} from '@nessie/mobile-ui/shell'
import type { PasswordSignIn } from '../../contract'
import type { SignInCopy } from '../copy'
import { passwordProblems } from '../password'

const FIELDS = ['email', 'password'] as const

/** The way in to an installation that keeps its own accounts, such as the one the first-run screen makes. */
export function PasswordForm({ copy, disabled, isLoading, onSubmit }: {
  copy: SignInCopy
  disabled: boolean
  isLoading: boolean
  onSubmit: (input: PasswordSignIn) => void
}) {
  const words = copy.firstRun
  const [values, setValues] = useState<PasswordSignIn>({ email: '', password: '' })
  const [errors, setErrors] = useState<ReturnType<typeof passwordProblems>>({})
  const submit = (): void => {
    const wrong = passwordProblems(values, words)
    setErrors(wrong)
    if (!disabled && Object.keys(wrong).length === 0) onSubmit({ ...values, email: values.email.trim() })
  }
  return (
    <>
      <NessieSectionHeader title={copy.signIn.local} />
      <NessiePageMargin>
        <View style={{ gap: space.s16 }}>
          {FIELDS.map(field => (
            <NessieFormField key={field} isRequired label={words[field]} error={errors[field]}>
              <NessieTextField placeholder={words[field]} value={values[field]} hasError={errors[field] !== undefined}
                disabled={disabled} isSecure={field === 'password'} autoCapitalize="none" autoCorrect={false}
                keyboardType={field === 'email' ? 'email-address' : 'default'}
                autoComplete={field === 'email' ? 'username' : 'current-password'}
                onChangeText={next => {
                  setValues(current => ({ ...current, [field]: next }))
                  setErrors(({ [field]: _cleared, ...rest }) => rest)
                }} />
            </NessieFormField>
          ))}
          <NessieButton fullWidth variant="primary" title={copy.signIn.signIn} isLoading={isLoading}
            disabled={disabled && !isLoading} onPress={submit} />
        </View>
      </NessiePageMargin>
    </>
  )
}
