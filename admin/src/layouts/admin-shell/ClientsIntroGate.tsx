import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useEffect, useState } from 'react'


import { ClientsIntroDialog } from '../../components/features/comms/setup/ClientsIntroDialog'
import { rememberTrialStarted, shouldIntroduce } from '../../components/features/comms/setup/clients-setup-state'
import { useCommsEndpoints } from '../../facades/comms/hooks'
import { useCommsTeams } from '../../facades/comms/teams'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'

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
  const navigate = useOpenRoute()
  const navigation = usePhoneNavigation()
  const endpointsQuery = useCommsEndpoints()
  const { endpoints, isLoading: teamsLoading } = useCommsTeams()
  const [open, setOpen] = useState<boolean | null>(null)
  const loaded = !teamsLoading && endpointsQuery.isSuccess
  useEffect(() => {
    if (open !== null || !loaded) return
    setOpen(shouldIntroduce({ channels: endpoints, loaded, recordsProvider: null }))
    // Decided once, when the reads first land.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loaded])

  const start = () => {
    rememberTrialStarted()
    setOpen(false)
  }
  const back = () => {
    if (navigation?.hasBack()) navigation.performRouteBack()
    else void navigate('/')
  }
  return <ClientsIntroDialog onBack={back} onStart={start} open={open === true} />
}
