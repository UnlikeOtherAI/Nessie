import { useEffect, useState } from 'react'
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native'
import {
  NessieButton, NessieErrorState, NessieFormField, NessieListRow, NessiePageHeader, NessiePageMargin, NessieSection,
  NessieSelect, NessieSpinner, space,
} from '@nessie/mobile-ui/shell'
import { interfaceLanguages } from '../../../../../admin/src/i18n/interface-languages'
import { APP_DISPLAY_NAME } from '../../../app-variant'
import type { NativeLocale } from '../../../i18n/native-locale'
import type { SignedInAccount } from '../../contract'
import { fill, navigationCopy } from '../../navigation/copy'
import type { SignedOutProps } from '../../services'
import { accountLabel } from '../../session/me'
import { interfaceOfApp } from '../../session/teams'
import { signInCopy, type SignInCopy } from '../copy'
import type { Entrance } from '../entrance'
import { EntryFrame } from './EntryFrame'
import { ProviderButtons } from './ProviderButtons'

type Props = SignedOutProps & {
  entrance: Entrance
  app: 'nessie' | 'family'
  report(error: unknown): void
  onLanguage(locale: NativeLocale): void
  /** Opens the guides on the website. Nessie Family has none yet. */
  onGuides?: () => void
}

/** The front door: signing in, or the wait until the app knows whether somebody is signed in already. */
export function SignedOutScreen(props: Props) {
  const { app, core, entrance, locale, onGuides, onLanguage, presentation, report, state } = props
  const copy = signInCopy(locale)
  const words = navigationCopy(locale).session
  if (state.phase === 'restoring') {
    return <EntryFrame presentation={presentation} locale={locale}><NessieSpinner /></EntryFrame>
  }
  if (state.phase === 'unavailable') {
    return (
      <EntryFrame presentation={presentation} locale={locale}>
        <NessieErrorState title={fill(words.unavailable, { app: APP_DISPLAY_NAME })} message={words.unavailableDetail}
          onRetry={() => core.store.retryNow()} />
      </EntryFrame>
    )
  }
  const languages = interfaceLanguages(interfaceOfApp(app))
  // An interface with fewer languages shows British words in place of the ones it lacks.
  const language = languages.some(({ code }) => code === locale) ? locale : 'en-GB'
  return (
    <EntryFrame presentation={presentation} locale={locale}>
      {app === 'family' && <FamilyMark />}
      <NessiePageHeader eyebrow={APP_DISPLAY_NAME} title={copy.headline[app === 'family' ? 'family' : 'work']} />
      <ProviderButtons copy={copy} entrance={entrance} intent={() => entrance.intent()} notice={entrance.why(state)}
        onFirstRun={() => entrance.enter('/bootstrap')} />
      <AccountsHere core={core} copy={copy} report={report} />
      <NessiePageMargin>
        <View style={{ gap: space.s16, paddingTop: space.s16 }}>
          <NessieFormField label={copy.signIn.language}>
            <NessieSelect placeholder={copy.signIn.language} value={language} onChange={onLanguage}
              options={languages.map(({ code, nativeName }) => ({ value: code, title: nativeName }))} />
          </NessieFormField>
          <NessieButton variant="plain" title={copy.code.title} onPress={() => entrance.openCode()} />
          {onGuides && <NessieButton variant="plain" title={copy.signIn.documentation} onPress={onGuides} />}
        </View>
      </NessiePageMargin>
    </EntryFrame>
  )
}

/** The family's mark above the headline. The page starts lower on a tall window, so the button is near the thumb. */
function FamilyMark() {
  const { height } = useWindowDimensions()
  return (
    <NessiePageMargin>
      <Image source={require('../../../../assets/family/mark.png')} accessible={false} resizeMode="contain"
        style={[styles.mark, { marginTop: Math.round(height * 0.06) }]} />
    </NessiePageMargin>
  )
}

const styles = StyleSheet.create({ mark: { width: 69, height: 72, marginBottom: space.s8 } })

/** Accounts this device still holds. The session of one can end while another one is as good as before. */
function AccountsHere({ core, copy, report }: Pick<Props, 'core' | 'report'> & { copy: SignInCopy }) {
  const [accounts, setAccounts] = useState<SignedInAccount[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    core.store.accounts().then(next => { if (current) setAccounts(next) }, report)
    return () => { current = false }
  }, [core, report])
  if (accounts.length === 0) return null

  const open = async ({ slot, user }: SignedInAccount): Promise<void> => {
    setBusy(true)
    setFailed(null)
    try {
      const outcome = await core.store.switchAccount(slot)
      if (outcome.kind !== 'signed-in') setFailed(fill(copy.signIn.continueFailed, { email: accountLabel(user) }))
    } catch (error) {
      report(error)
      setFailed(fill(copy.signIn.continueFailed, { email: accountLabel(user) }))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <NessieSection title={copy.signIn.accounts}>
        {accounts.map(account => (
          <NessieListRow key={account.slot ?? 'original'} title={account.user.displayName ?? accountLabel(account.user)}
            subtitle={fill(copy.signIn.continueAs, { email: accountLabel(account.user) })}
            accessory={{ kind: 'chevron' }}
            onPress={busy ? undefined : () => { void open(account) }} />
        ))}
      </NessieSection>
      {failed !== null && <NessieErrorState layout="inline" message={failed} />}
    </>
  )
}
