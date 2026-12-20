import { useOpenRoute } from '../../navigation/useOpenRoute'
import { Suspense, useEffect, useState } from 'react'


import { rememberTrialStarted, shouldIntroduce, trialStarted } from '../../facades/comms/clients-setup-state'
import { useCommsEndpoints } from '../../facades/comms/hooks'
import { useCommsTeams } from '../../facades/comms/teams'
import { lazyDoorway } from '../../hooks/lazy-doorway'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { isNativeClientsRoute } from '../../navigation/native-clients-routes'
import { isAndroidNativePage } from '../../lib/native-shell'
import { NativePhoneChat } from './NativePhoneChat'

const ClientsIntroDialog = lazyDoorway(() => import('../../components/features/comms/setup/ClientsIntroDialog')
  .then((module) => module.ClientsIntroDialog))

/**
 * The one door into Clients while nothing is set up and the trial has not
 * been started in this browser. It lives with the shell because the shell
 * mounts it over every `/comms` route — Mail, a person's own connected
 * mailbox, stays open to them — and it dispatches Back through the
 * shell's resolver (components may not reach into layouts),
 * so a deep link meets the same introduction as the home does. Go back
 * returns to the screen the person came from, or to the home when there is
 * none; only Start opens the section. The decision is made once, when the
 * reads first land, so a channel added later does not close it mid-sentence.
 */
export const ClientsIntroGate = () => {
  const native = isNativeClientsRoute('/compose/clients-intro') || isAndroidNativePage('/compose/clients-intro')
  const navigate = useOpenRoute()
  const navigation = usePhoneNavigation()
  const endpointsQuery = useCommsEndpoints()
  const { endpoints, isLoading: teamsLoading } = useCommsTeams()
  // Undecided until the reads land; then the introduction stands, or was never
  // needed. Once it has stood it stays mounted, so Start still plays its exit.
  const [intro, setIntro] = useState<'undecided' | 'unneeded' | 'standing' | 'started'>('undecided')
  const loaded = !teamsLoading && endpointsQuery.isSuccess
  // No press opens the introduction, so its code is asked for on arrival,
  // while the reads that decide it are on their way — and only in a browser
  // that has not started the trial, the one place it can stand.
  useEffect(() => { if (!native && !trialStarted()) ClientsIntroDialog.preload() }, [native])
  useEffect(() => {
    if (intro !== 'undecided' || !loaded) return
    setIntro(shouldIntroduce({ channels: endpoints, loaded, recordsProvider: null }) ? 'standing' : 'unneeded')
    // Decided once, when the reads first land.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intro, loaded])

  const start = () => {
    rememberTrialStarted()
    setIntro('started')
  }
  const back = () => {
    if (navigation?.hasBack()) navigation.performRouteBack()
    else void navigate('/')
  }
  if (intro === 'undecided' || intro === 'unneeded') return null
  if (native) {
    return intro === 'standing'
      ? <NativePhoneChat close={back} onConfirm={start} path="/compose/clients-intro" />
      : null
  }
  return (
    <Suspense fallback={null}>
      <ClientsIntroDialog onBack={back} onStart={start} open={intro === 'standing'} />
    </Suspense>
  )
}
