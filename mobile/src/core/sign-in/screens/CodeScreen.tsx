import { useState } from 'react'
import {
  NessieBottomBar, NessieButton, NessieFormField, NessiePageHeader, NessiePageMargin, NessieTextField,
} from '@nessie/mobile-ui/shell'
import { parseSessionDebugImport, SessionDebugImportError } from '../../../../../admin/src/lib/session-debug-code'
import { ADMIN_URL } from '../../../app-variant'
import { problemText, signInCopy } from '../copy'
import { problemOf } from '../problems'
import { EntryFrame } from './EntryFrame'
import type { EntryScreenProps } from './EntryOverlay'

/** Signs in with a one-off code that somebody made on a device where they are signed in already. */
export function CodeScreen({ core, entrance, locale, presentation, report }: EntryScreenProps) {
  const copy = signInCopy(locale)
  const words = copy.code
  const [raw, setRaw] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const submit = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      const outcome = await core.store.redeemCode(parseSessionDebugImport(raw, ADMIN_URL).token)
      if (outcome.kind === 'signed-in') return
      const problem = problemOf(outcome)
      setError(problem.reason === 'failed' ? words.refused : problemText(copy, problem))
    } catch (failure) {
      if (!(failure instanceof SessionDebugImportError)) report(failure)
      setError(words.refused)
    } finally { setBusy(false) }
  }
  return (
    <EntryFrame presentation={presentation} locale={locale} title={words.title}
      onClose={busy ? undefined : () => entrance.close()}
      bottomBar={(
        <NessieBottomBar>
          <NessieButton fullWidth variant="primary" title={words.signIn} isLoading={busy}
            disabled={!raw.trim()} onPress={() => { void submit() }} />
        </NessieBottomBar>
      )}>
      <NessiePageHeader title={words.title} subtitle={words.detail} />
      <NessiePageMargin>
        <NessieFormField isRequired label={words.title} error={error}>
          <NessieTextField placeholder={words.title} value={raw} hasError={error !== undefined} disabled={busy}
            isSecure autoCapitalize="none" autoCorrect={false} autoComplete="one-time-code"
            onChangeText={next => {
              setRaw(next)
              setError(undefined)
            }} />
        </NessieFormField>
      </NessiePageMargin>
    </EntryFrame>
  )
}
