import { useEffect, useRef, useState } from 'react'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { OrganizationWideMarker } from '../../../components/shared/OrganizationWideMarker'
import { FormField } from '../../../components/shared/FormField'
import { Input } from '../../../components/shared/FormControls'
import { SaveStatus } from '../../../components/shared/SaveStatus'
import { SettingsPanel, type SettingsTabHostProps } from '../../../components/shared/SettingsPanel'
import { SettingsGroup, SettingsRow } from '../../../components/shared/SettingsRows'
import { TeamAvatarPanel } from './TeamAvatarPanel'
import { TeamCallProvider } from './TeamCallProvider'
import { useRenameTeam } from '../../../facades/projects/hooks'
import { useAutosave } from '../../../hooks/useAutosave'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import type { MeResponse } from '@nessie/schemas'
import type { TeamRecord } from '../../../lib/api-client'
import { useTenantHost } from '../../../facades/team/tenant-host'

/**
 * The team's address as it is today, from the session's UOA directory.
 *
 * The directory is where both labels live — a team slug is unique only inside
 * its organisation, so neither is a hostname on its own — and it is already
 * loaded for the team switcher, so showing the address costs no request.
 * Absent on a local install, which has no addresses at all.
 */
const currentAddress = (me: MeResponse | null, teamId: string | undefined) => {
  const entry = me?.uoaTeams?.find((team) => team.active)
  // A family's organisation address is generated and never shown: a family
  // lives at the family address (docs/standards/team-hosts.md).
  if (!entry?.teamSlug || !entry.orgSlug || entry.interface === 'family') return null
  if (teamId && me?.context.teamId !== teamId) return null
  return { orgSlug: entry.orgSlug, teamSlug: entry.teamSlug }
}

export const renameHelp = (
  externallyManaged: boolean,
  renamable: boolean,
  t: (key: string) => string,
): string | undefined => {
  if (!externallyManaged) return undefined
  return renamable
    ? t('team.renameHelp')
    : t('team.renameInactiveHelp')
}

/**
 * A team's own identity: its name and the company picture UnlikeOtherAI
 * holds for it.
 *
 * Both are UOA's to store — a team *is* a UOA team — and both are changed
 * from here anyway, because the write is relayed to UOA rather than made
 * locally. This screen used to disable the field and say "rename it there and
 * it will follow here", which left the only way to rename your own team
 * outside the product you were standing in.
 */

export const useTeamProfile = (team?: TeamRecord) => {
  const { t } = useTranslation('settings')
  const rename = useRenameTeam()
  const { me, reconcileSession } = useAuthSession()
  const { data: tenantHost } = useTenantHost()
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [error, setError] = useState<string | null>(null)

  // Seed the input from the loaded team once per team id. Keying on the whole
  // record would let a background refetch clobber a name being typed, so
  // `team` is read at this render rather than depended on.
  const teamId = team?.id
  const address = currentAddress(me, teamId)
  useEffect(() => {
    if (team) setName(team.name)
    setSlug(address?.teamSlug ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId, address?.teamSlug])

  const externallyManaged = team?.externallyManaged ?? false
  // UnlikeOtherAI authorizes the rename as the signed-in person *in the
  // team they are in*: the assertion Nessie signs names one team and
  // UOA refuses it against any other. So this screen's team picker can
  // show another team but cannot rename it, and saying so beats a 403.
  const active = !team || team.id === me?.context.teamId
  const renamable = active || !externallyManaged
  const slugDirty = Boolean(address) && slug.trim() !== '' && slug.trim() !== address?.teamSlug

  // The name the route last stored: every write carries a name, and an address change carries this one.
  const storedName = useRef(team?.name ?? '')
  useEffect(() => {
    if (team) storedName.current = team.name
  }, [team])
  const autosave = useAutosave<{ name?: string; slug?: string }>(async (patch) => {
    if (!team) return
    const sentName = patch.name ?? storedName.current
    const stored = await rename.mutateAsync({
      name: sentName,
      // Only when it changed: sending the current address is a no-op
      // upstream, but it makes every rename look like an address change in
      // UOA's own audit trail.
      ...(patch.slug === undefined ? {} : { slug: patch.slug }),
      teamId: team.id,
    })
    storedName.current = stored.name
    // UnlikeOtherAI normalizes what it accepted and the route answers with what
    // it stored: the fields adopt it, unless the person has typed on since.
    setName((typed) => (typed.trim() === sentName ? stored.name : typed))
    if (stored.slug && patch.slug !== undefined) {
      const sentSlug = patch.slug
      setSlug((typed) => (typed.trim() === sentSlug ? stored.slug ?? typed : typed))
    }
    // The team switcher labels rows from the session payload, not from
    // the team list, so re-read it — otherwise the rail keeps the old name
    // until the next login and the rename looks like it only half worked.
    // The rename has landed by now: a re-read that fails is not a refused save.
    await reconcileSession().catch(() => null)
  }, (_patch, cause) => setError(formErrorMessage(cause, t('team.saveFailed'))))

  // The name saves when it is left or on Enter; an emptied field goes back to the name the team has.
  const commitName = (value = name) => {
    if (!team) return
    const next = value.trim()
    if (!next) {
      setName(storedName.current)
      return
    }
    setName(next)
    if (next === storedName.current) return
    setError(null)
    autosave.save({ name: next })
  }
  // The address changes only on its own press: the old one stops working, and the line above the button says so.
  const changeAddress = () => {
    if (!slugDirty) return
    setError(null)
    autosave.save({ slug: slug.trim() })
  }
  const baseDomain = tenantHost?.teamHostBaseDomain
  return { t, me, name, setName, slug, setSlug, slugDirty, address, externallyManaged, renamable, commitName,
    changeAddress, baseDomain, autosave, error }
}

export const TeamProfilePage = ({ host, team }: { host?: SettingsTabHostProps; team?: TeamRecord }) => {
  const { t, me, name, setName, slug, setSlug, slugDirty, address, externallyManaged, renamable, commitName,
    changeAddress, baseDomain, autosave, error } = useTeamProfile(team)

  return (
    <SettingsPanel eyebrow={t('team.teams')} host={host} title={t('profile.title')}>
      <div className="settings-content-stack">
        <SettingsGroup title={t('team.name')}>
          <div className="settings-group-inset grid min-w-0 gap-3">
            <FormField
              className="min-w-0"
              help={renameHelp(externallyManaged, renamable, t)}
              label={t('team.teamName')}
            >
              <Input
                disabled={!team || !renamable}
                onBlur={() => commitName()}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') commitName()
                }}
                placeholder={t('team.teamName')}
                value={name}
              />
            </FormField>
            {address ? (
              <FormField
                className="min-w-0"
                help={
                  baseDomain ? t('team.addressHelp', {
                    slug: slug.trim() || '…',
                    domain: `${address.orgSlug}.${baseDomain}`,
                  }) : undefined
                }
                label={t('team.address')}
              >
                <Input
                  disabled={!team || !renamable}
                  onChange={(event) => setSlug(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') changeAddress()
                  }}
                  placeholder={t('team.addressPlaceholder')}
                  value={slug}
                />
              </FormField>
            ) : null}
            {address && slugDirty && renamable ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm text-[color:var(--tx2)]">
                  {t('team.addressChange', {
                    current: `${address.teamSlug}.${address.orgSlug}.${baseDomain}`,
                    next: `${slug.trim()}.${address.orgSlug}.${baseDomain}`,
                  })}
                </p>
                <button className="admin-button admin-button-primary admin-button-compact"
                  disabled={autosave.state === 'saving'} onClick={changeAddress} type="button">
                  {t('team.changeAddress')}
                </button>
              </div>
            ) : null}
            {renamable ? <SaveStatus error={error} onRetry={autosave.retry} state={autosave.state} /> : null}
          </div>
        </SettingsGroup>

        {/*
          UnlikeOtherAI hosts the team picture; Nessie stores none of its
          own. A team with no UOA binding — a local install, or a purely
          local team — therefore has nothing to preview and nowhere to upload
          to, so the panel is withheld rather than offering buttons that can
          only 404.
        */}
        {externallyManaged ? <TeamAvatarPanel team={team} /> : null}

        {team ? <TeamCallProvider team={team} /> : null}

        {team?.organizationWide && !externallyManaged ? (
          <SettingsGroup title={t('members.local.people')}>
            <SettingsRow title={t('members.local.people')}>
              <div className="flex items-center gap-2 text-sm text-[color:var(--tx2)]">
                {t('team.organizationWidePeople')} <OrganizationWideMarker />
              </div>
            </SettingsRow>
          </SettingsGroup>
        ) : team && team.id === me?.context.teamId ? (
          // People is the working team's roster, so only that team's page opens it.
          <SettingsGroup title={t('members.local.people')}>
            <SettingsRow description={t('team.peopleDescription')} title={t('members.local.people')}>
              <Link className="admin-button admin-button-secondary" to="/admin/people">
                {t('team.openPeople')}
              </Link>
            </SettingsRow>
          </SettingsGroup>
        ) : null}
      </div>
    </SettingsPanel>
  )
}
