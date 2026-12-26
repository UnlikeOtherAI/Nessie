import { useEffect, useReducer, useState, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import {
  NessieButton, NessieEmptyState, NessieErrorState, NessiePageMargin, NessieSpinner, space,
} from '@nessie/mobile-ui/shell'
import { problemText, type SignInCopy } from '../copy'
import type { Entrance } from '../entrance'
import type { SignInOptions } from '../flow'
import type { SignInIntent } from '../intent'
import type { SignInProblem } from '../problems'
import { PasswordForm } from './PasswordForm'

type Props = {
  copy: SignInCopy
  entrance: Entrance
  intent: () => SignInIntent
  /** Why this screen shows, until a sign-in has something newer to say. */
  notice?: string | null
  /** The installation is empty: the first account is made here instead. */
  onFirstRun?: () => void
}

/** The ways to sign in, the one that is working, and what the last one ended with. */
export function ProviderButtons({ copy, entrance, intent, notice = null, onFirstRun }: Props) {
  const { flow } = entrance
  const { busy, problem } = useSyncExternalStore(flow.subscribe, flow.getState)
  const [answer, setAnswer] = useState<SignInOptions | { problem: SignInProblem } | null>(null)
  const [attempt, retry] = useReducer((count: number) => count + 1, 0)
  useEffect(() => {
    let current = true
    setAnswer(null)
    void flow.providers().then(next => { if (current) setAnswer(next) })
    return () => { current = false }
  }, [flow, attempt])

  const password = answer !== null && 'providers' in answer ? answer.passwordProvider : null
  const said = problem ? problemText(copy, problem) : notice
  return (
    <>
      {said !== null && <NessieErrorState layout="inline" message={said} />}
      {answer === null ? <NessieSpinner /> : 'problem' in answer
        ? <NessieErrorState message={answer.problem.reason === 'offline' ? copy.signIn.loadFailed
          : problemText(copy, answer.problem)} onRetry={retry} />
        : answer.providers.length === 0 ? password === null && (
          <NessieEmptyState icon="lock" title={answer.firstRun ? copy.firstRun.title : copy.signIn.none}
            message={answer.firstRun ? copy.firstRun.detail : undefined}>
            {answer.firstRun && onFirstRun
              ? <NessieButton title={copy.firstRun.create} variant="primary" onPress={onFirstRun} /> : null}
          </NessieEmptyState>
        ) : (
          <NessiePageMargin>
            <View style={{ gap: space.s8 }}>
              {answer.providers.map(({ label, providerId, type }, index) => (
                <NessieButton key={providerId} fullWidth variant={index === 0 ? 'primary' : 'secondary'}
                  title={answer.providers.length === 1 && type === 'uoa' ? copy.signIn.getIn : label}
                  isLoading={busy === providerId} disabled={busy !== null && busy !== providerId}
                  onPress={() => { void flow.start(providerId, intent()) }} />
              ))}
            </View>
          </NessiePageMargin>
        )}
      {password !== null && (
        <PasswordForm copy={copy} disabled={busy !== null} isLoading={busy === password}
          onSubmit={input => { void flow.password(password, input, intent()) }} />
      )}
    </>
  )
}
