import { useEffect, useState, useSyncExternalStore } from 'react'
import { BackHandler, View } from 'react-native'
import {
  NessieButton, NessieErrorState, NessiePageHeader, NessiePageMargin, NessieSpinner, space,
} from '@nessie/mobile-ui/shell'
import { fill } from '../../navigation/copy'
import type { EntryProps } from '../../services'
import { problemText, signInCopy } from '../copy'
import type { Entrance } from '../entrance'
import type { SignInProblem } from '../problems'
import { EntryFrame } from './EntryFrame'

export type EntryScreenProps = Omit<EntryProps, 'onCover'> & {
  entrance: Entrance
  app: 'nessie' | 'family'
  report(error: unknown): void
}

/** What `Entrance` puts over the app: another account, a new team, a team on its way, or the lack of one. */
export function EntryOverlay({ onCover, ...props }: EntryProps & EntryScreenProps) {
  const { core, entrance } = props
  const view = useSyncExternalStore(entrance.subscribe, entrance.getState)
  const session = useSyncExternalStore(core.store.subscribe, core.store.session)
  // The front door is beneath: everything here but the first account, a code and an organisation's link
  // belongs to somebody who is signed in.
  const before = view?.kind === 'bootstrap' || view?.kind === 'code'
  const shown = view?.kind === 'browser' || before !== (session !== null) ? view : null
  const covered = shown !== null
  useEffect(() => { onCover(covered) }, [covered, onCover])

  // Registered after the core's own, so Android asks this one first. Nothing beneath may answer Back.
  const leaves = shown?.kind === 'add-account' || shown?.kind === 'create' || shown?.kind === 'bootstrap'
    || shown?.kind === 'code' || shown?.kind === 'browser' || shown?.kind === 'opening' && shown.failed && !shown.home
  useEffect(() => {
    if (!covered) return undefined
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (leaves) entrance.close()
      return true
    })
    return () => subscription.remove()
  }, [covered, entrance, leaves])

  switch (shown?.kind) {
    case undefined: return null
    case 'add-account': return <AddAccountScreen {...props} />
    case 'create': {
      const { CreateScreen } = require('./CreateScreen') as typeof import('./CreateScreen')
      return <CreateScreen {...props} />
    }
    case 'homeless': {
      const { HomelessScreen } = require('./HomelessScreen') as typeof import('./HomelessScreen')
      return <HomelessScreen {...props} />
    }
    case 'bootstrap': {
      const { FirstRunScreen } = require('./FirstRunScreen') as typeof import('./FirstRunScreen')
      return <FirstRunScreen {...props} token={shown.token} />
    }
    case 'code': {
      const { CodeScreen } = require('./CodeScreen') as typeof import('./CodeScreen')
      return <CodeScreen {...props} />
    }
    case 'opening': return <OpeningScreen {...props} view={shown} />
    case 'browser': return <BrowserEntryScreen key={shown.ssoIntent} {...props} />
  }
}

function AddAccountScreen({ core, entrance, locale, presentation }: EntryScreenProps) {
  const copy = signInCopy(locale)
  const email = core.store.session()?.me.user.email ?? ''
  const { ProviderButtons } = require('./ProviderButtons') as typeof import('./ProviderButtons')
  return (
    <EntryFrame presentation={presentation} locale={locale} title={copy.signIn.addTitle}
      onClose={() => entrance.close()}>
      <NessiePageHeader title={copy.signIn.addTitle} subtitle={fill(copy.signIn.addLede, { email })} />
      <ProviderButtons copy={copy} entrance={entrance} intent={() => ({ kind: 'add-account' })} />
    </EntryFrame>
  )
}

/** An organisation's own sign-in, which only a browser can finish. */
function BrowserEntryScreen({ entrance, locale, presentation }: EntryScreenProps) {
  const copy = signInCopy(locale)
  const [opening, setOpening] = useState(false)
  const [problem, setProblem] = useState<SignInProblem | null>(null)
  const open = async (): Promise<void> => {
    setOpening(true)
    setProblem(null)
    setProblem(await entrance.continueInBrowser())
    setOpening(false)
  }
  return (
    <EntryFrame presentation={presentation} locale={locale} title={copy.signIn.signIn}
      onClose={() => entrance.close()}>
      <NessiePageHeader title={copy.signIn.signIn} subtitle={copy.entry.needsBrowser} />
      {problem !== null && <NessieErrorState layout="inline" message={
        problem.reason === 'offline' || problem.reason === 'limited' ? problemText(copy, problem)
          : copy.entry.browserFailed} />}
      <NessiePageMargin>
        <NessieButton fullWidth variant="primary" title={copy.entry.openBrowser} isLoading={opening}
          onPress={() => { void open() }} />
      </NessiePageMargin>
    </EntryFrame>
  )
}

type OpeningProps = EntryScreenProps & { view: Extract<ReturnType<Entrance['getState']>, { kind: 'opening' }> }

function OpeningScreen({ core, entrance, locale, presentation, view }: OpeningProps) {
  const copy = signInCopy(locale)
  if (!view.failed) {
    return (
      <EntryFrame presentation={presentation} locale={locale}>
        <NessieSpinner label={view.name ? fill(copy.entry.opening, { name: view.name }) : undefined} />
      </EntryFrame>
    )
  }
  return (
    <EntryFrame presentation={presentation} locale={locale} title={view.name ?? copy.teams.team}
      onClose={view.home ? undefined : () => entrance.close()}>
      <NessieErrorState message={copy.entry.unavailable} onRetry={() => entrance.retry()} />
      {view.home && (
        <NessiePageMargin>
          <View style={{ gap: space.s8 }}>
            <NessieButton fullWidth title={copy.entry.otherAccount} onPress={() => entrance.addAccount()} />
            <NessieButton fullWidth variant="plain" title={copy.entry.signOut}
              onPress={() => { void core.signOut() }} />
          </View>
        </NessiePageMargin>
      )}
    </EntryFrame>
  )
}
