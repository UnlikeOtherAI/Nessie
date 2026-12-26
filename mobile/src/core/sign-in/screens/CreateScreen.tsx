import { useEffect, useState, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import {
  NessieBottomBar, NessieButton, NessieErrorState, NessieFormField, NessiePageMargin, NessieSelect,
  NessieText, NessieTextField, space,
} from '@nessie/mobile-ui/shell'
import { randomBytes } from '../../../lib/random-bytes'
import { fill } from '../../navigation/copy'
import { fieldsOf, readData, ReadRefusedError, textOf } from '../../navigation/read'
import { SessionEndedError } from '../../session/request'
import { activeTeam, interfaceOfApp } from '../../session/teams'
import { signInCopy } from '../copy'
import {
  addsTeams, checkAddress, detectedRegion, kindsFor, newTeamError, REGIONS, suggestedAddress, type AddressAnswer,
  type NewTeamKind, type Region,
} from '../new-team'
import { EntryFrame } from './EntryFrame'
import type { EntryScreenProps } from './EntryOverlay'

const TYPING_PAUSE_MS = 300

const newKey = (): string => Array.from(randomBytes(16), byte => byte.toString(16).padStart(2, '0')).join('')

/** Makes an organisation, a team in the open organisation, or a family, and opens it. */
export function CreateScreen({ app, core, entrance, locale, presentation, report }: EntryScreenProps) {
  const copy = signInCopy(locale)
  const me = useSyncExternalStore(core.store.subscribe, core.store.session)?.me
  const team = me ? activeTeam(me, interfaceOfApp(app)) : null
  const [mayAddTeam, setMayAddTeam] = useState(false)
  const [chosen, setChosen] = useState<NewTeamKind | null>(null)
  const [name, setName] = useState('')
  /** Null follows the name, until the person writes an address of their own. */
  const [typed, setTyped] = useState<string | null>(null)
  const [region, setRegion] = useState<Region | null>(null)
  const [nameMissing, setNameMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Kept for every retry, so a second try returns what the first one made.
  const [idempotencyKey, setKey] = useState(newKey)

  const inTeam = team !== null
  useEffect(() => {
    if (!inTeam) return undefined
    let current = true
    readData(core.request, '/api/v1/identity/organizations/current').then(organisation => {
      if (current) setMayAddTeam(addsTeams(textOf(fieldsOf(organisation).role)))
    }, (failure: unknown) => { if (!(failure instanceof SessionEndedError)) report(failure) })
    return () => { current = false }
  }, [core, inTeam, report])

  const kinds = kindsFor(app, inTeam && mayAddTeam)
  const kind = chosen !== null && kinds.includes(chosen) ? chosen : kinds[0] ?? 'organisation'
  const address = kind === 'family' ? '' : typed ?? suggestedAddress(name)
  const answer = useAddress(core, kind, address, team?.choice.organizationId ?? null)
  const refused = answer !== null && answer !== 'available' && answer !== 'unknown' && answer !== 'checking'
  const picked = region ?? (me ? detectedRegion(me) : 'US')

  const submit = async (): Promise<void> => {
    setNameMissing(!name.trim())
    if (busy || !name.trim() || refused) return
    setBusy(true)
    setError(null)
    try {
      await entrance.make({ kind, name, address, region: picked, idempotencyKey, language: locale })
    } catch (failure) {
      if (failure instanceof SessionEndedError) return
      report(failure)
      if (failure instanceof ReadRefusedError && failure.code === 'IDEMPOTENCY_KEY_REUSED') setKey(newKey())
      setError(newTeamError(failure, copy))
    } finally { setBusy(false) }
  }

  const titles: Record<NewTeamKind, string> = {
    team: team?.organization ? fill(copy.create.inOrganisation, { name: team.organization })
      : copy.create.inThisOrganisation,
    organisation: copy.create.newOrganisation, family: copy.create.title.family,
  }
  return (
    <EntryFrame presentation={presentation} locale={locale} title={copy.create.title[kind]}
      onClose={busy ? undefined : () => entrance.close()}
      bottomBar={(
        <NessieBottomBar>
          <NessieButton fullWidth variant="primary" title={copy.create.submit[kind]} isLoading={busy}
            disabled={refused} onPress={() => { void submit() }} />
        </NessieBottomBar>
      )}>
      {error !== null && <NessieErrorState layout="inline" message={error} />}
      <NessiePageMargin>
        <View style={{ gap: space.s16 }}>
          {kinds.length > 1 && (
            <NessieFormField label={copy.create.what}>
              <NessieSelect placeholder={copy.create.what} value={kind} disabled={busy}
                options={kinds.map(value => ({ value, title: titles[value] }))}
                onChange={next => {
                  setChosen(next)
                  setError(null)
                }} />
            </NessieFormField>
          )}
          <NessieFormField isRequired label={kind === 'family' ? copy.create.familyName : copy.create.name}
            error={nameMissing ? copy.create.nameRequired : null}>
            <NessieTextField placeholder={copy.create.example[kind]} value={name} hasError={nameMissing}
              disabled={busy} maxLength={100} autoCapitalize="words" autoComplete="off"
              onChangeText={next => {
                setName(next)
                setNameMissing(false)
              }} />
          </NessieFormField>
          {kind !== 'family' && (
            <NessieFormField label={copy.address.label} error={refused ? copy.address[answer] : null}
              help={answer === 'checking' ? copy.address.checking
                : answer === 'available' ? copy.address.available : copy.address.explanation}>
              <NessieTextField placeholder={copy.address.example[kind]} value={address} hasError={refused}
                disabled={busy} maxLength={63} autoCapitalize="none" autoCorrect={false} autoComplete="off"
                keyboardType="url" onChangeText={next => setTyped(next.trim().toLowerCase())} />
            </NessieFormField>
          )}
          {kind === 'organisation' && (
            <NessieFormField label={copy.region.title} help={fill(copy.region.help, {
              currency: REGIONS.find(row => row.region === picked)?.currency ?? '',
            })}>
              <NessieSelect placeholder={copy.region.title} value={picked} disabled={busy} onChange={setRegion}
                options={REGIONS.map(row => ({
                  value: row.region, title: `${copy.region.names[row.region]} · ${row.currency}`,
                }))} />
            </NessieFormField>
          )}
          <NessieText variant="footnote" color="inkSubtle">{copy.create.explanation[kind]}</NessieText>
        </View>
      </NessiePageMargin>
    </EntryFrame>
  )
}

/** Whether an address is free, asked when typing pauses. Null for no address. */
const useAddress = (
  core: EntryScreenProps['core'], kind: NewTeamKind, address: string, organizationId: string | null,
): AddressAnswer | 'checking' | null => {
  const [known, setKnown] = useState<{ of: string; answer: AddressAnswer } | null>(null)
  const asked = kind === 'family' || !address ? null : `${kind}:${address}`
  useEffect(() => {
    if (asked === null || kind === 'family') return undefined
    let current = true
    const timer = setTimeout(() => {
      checkAddress(core.request, kind, address, organizationId)
        // An answer that did not come is no refusal: creating the team is then the real one.
        .catch((): AddressAnswer => 'unknown')
        .then(answer => { if (current) setKnown({ of: asked, answer }) })
    }, TYPING_PAUSE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [address, asked, core, kind, organizationId])
  return asked === null ? null : known?.of === asked ? known.answer : 'checking'
}
