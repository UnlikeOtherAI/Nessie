import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import {
  NessieButton, NessieButtonRow, NessieErrorState, NessieListRow, NessiePageHeader, NessiePageMargin,
  NessieSection, space,
} from '@nessie/mobile-ui/shell'
import { fill } from '../../navigation/copy'
import { readMeAgain } from '../../session/me'
import { SessionEndedError } from '../../session/request'
import { interfaceOfApp } from '../../session/teams'
import { signInCopy } from '../copy'
import { declineInvitation, invitationLabel, invitationsOf, type Invitation } from '../invitations'
import { EntryFrame } from './EntryFrame'
import type { EntryScreenProps } from './EntryOverlay'

/** Signed in, and in no team this app is for: the ways to get into one. */
export function HomelessScreen({ app, core, entrance, locale, presentation, report }: EntryScreenProps) {
  const copy = signInCopy(locale)
  const session = useSyncExternalStore(core.store.subscribe, core.store.session)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  /** An invitation may be new, or was accepted in a browser meanwhile. */
  const look = useCallback(async (): Promise<void> => {
    try {
      await readMeAgain(core.store, core.request)
      entrance.settle()
    } catch (failure) {
      if (!(failure instanceof SessionEndedError)) report(failure)
    }
  }, [core, entrance, report])
  useEffect(() => {
    void look()
    return core.context().onForeground(foreground => { if (foreground) void look() })
  }, [core, look])

  if (!session) return null
  const { me } = session
  const answer = async (invitation: Invitation, work: () => Promise<void>, failed: string): Promise<void> => {
    setBusy(invitation.inviteId)
    setError(null)
    try { await work() } catch (failure) {
      report(failure)
      setError(failed)
    } finally { setBusy(null) }
  }
  const invitations = invitationsOf(me, interfaceOfApp(app))
  return (
    <EntryFrame presentation={presentation} locale={locale}>
      <NessiePageHeader title={copy.entry.noTeam[app === 'family' ? 'family' : 'work']}
        subtitle={copy.entry.noTeamDetail} />
      {error !== null && <NessieErrorState layout="inline" message={error} />}
      {invitations.length > 0 && (
        <NessieSection title={copy.invitations.title}>
          {invitations.map(invitation => (
            <View key={invitation.inviteId} style={{ paddingBottom: space.s12 }}>
              <NessieListRow title={invitationLabel(invitation)} subtitle={invitation.invitedBy
                ? fill(copy.invitations.invitedBy, { name: invitation.invitedBy }) : undefined} />
              <NessiePageMargin>
                <NessieButtonRow>
                  <NessieButton variant="primary" size="compact" title={copy.invitations.accept}
                    isLoading={busy === invitation.inviteId} disabled={busy !== null && busy !== invitation.inviteId}
                    onPress={() => {
                      void answer(invitation, () => entrance.accept(invitation), copy.invitations.acceptFailed)
                    }} />
                  <NessieButton size="compact" title={copy.invitations.decline} disabled={busy !== null}
                    onPress={() => {
                      void answer(invitation, async () => {
                        await declineInvitation(core.request, invitation)
                        await readMeAgain(core.store, core.request)
                      }, copy.invitations.declineFailed)
                    }} />
                </NessieButtonRow>
              </NessiePageMargin>
            </View>
          ))}
        </NessieSection>
      )}
      <NessiePageMargin>
        <View style={{ gap: space.s8 }}>
          {/* Only a session of the provider can make a team there. */}
          {me.auth.providerType === 'uoa' && (
            <NessieButton fullWidth variant={invitations.length > 0 ? 'secondary' : 'primary'}
              title={copy.create.title[app === 'family' ? 'family' : 'organisation']}
              onPress={() => entrance.openCreate()} />
          )}
          <NessieButton fullWidth title={copy.entry.otherAccount} onPress={() => entrance.addAccount()} />
          <NessieButton fullWidth variant="plain" title={copy.entry.signOut} onPress={() => { void core.signOut() }} />
        </View>
      </NessiePageMargin>
    </EntryFrame>
  )
}
