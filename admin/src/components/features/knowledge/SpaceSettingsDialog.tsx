import { userDisplayLabel } from '../../../lib/user-display-label'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgents } from '../../../facades/agents/hooks'
import { useUsers } from '../../../facades/users/hooks'
import { useTeamMembers } from '../../../facades/users/team-members'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { toFormErrors } from '../../../facades/forms/form-errors'
import { useAutosave } from '../../../hooks/useAutosave'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Dialog } from '../../shared/Dialog'
import { FormActions } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input, Textarea } from '../../shared/FormControls'
import { QueryState } from '../../shared/QueryState'
import { SaveStatus } from '../../shared/SaveStatus'
import { SectionLabel } from '../../primitives/SectionLabel'
import { Switch } from '../../primitives/Switch'
import { useKnowledgeSpace, type KnowledgeSpaceRecord, type UpdateSpaceInput } from '../../../facades/knowledge/hooks'
import type { SpaceSettingsTarget } from './useKnowledgeNavigation'
import {
  MemberChecklist,
  type KnowledgeMemberOption,
} from './MemberChecklist'

type SpaceChange = {
  description?: string | null
  memberAgentIds?: string[]
  memberUserIds?: string[]
  name?: string
  visibility?: KnowledgeSpaceRecord['visibility']
  writeRestricted?: boolean
}

type SpaceSettingsDialogProps = {
  canManageAccess: boolean
  focusName?: boolean
  onClose: () => void
  /** Writes the fields that changed; rejects with the server's refusal. */
  onSave: (input: SpaceChange) => Promise<void>
  open: boolean
  projectRootName?: string
  space: KnowledgeSpaceRecord
}

/** A root row can open settings while another document is still on screen.
 * Only the space named by that row can supply the form and accept its saves. */
export const SpaceSettingsForTarget = ({
  canManageSpace = true, onClose, onSave, projectRootName, selectedSpace, target,
}: {
  canManageSpace?: boolean
  onClose: () => void
  onSave: (input: UpdateSpaceInput) => Promise<void>
  projectRootName?: string
  selectedSpace: KnowledgeSpaceRecord | null
  target: SpaceSettingsTarget
}) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: finder } = useTranslation('knowledgeFinder')
  const matches = (record: KnowledgeSpaceRecord | undefined | null): record is KnowledgeSpaceRecord =>
    record?.id === target.spaceId && Boolean(record.canManageAccess || (canManageSpace && record.canWrite))
  const current = matches(selectedSpace) ? selectedSpace : null
  const query = useKnowledgeSpace(current ? undefined : target.spaceId)
  const space = current ?? (matches(query.data) && !query.isSaved && !query.isError ? query.data : null)
  if (!space) return (
    <Dialog largeClose onClose={onClose} open title={t('spaceSettings')}>
      <QueryState errorLabel={finder('couldNotLoadYourDocumentSpaces')} loadingLabel={t('loading')}
        query={{ isLoading: query.isFetching, isError: !query.isFetching, refetch: query.refetch }}>
        {() => null}
      </QueryState>
    </Dialog>
  )
  return <SpaceSettingsDialog canManageAccess={Boolean(space.canManageAccess)} focusName={target.focusName}
    onClose={onClose} onSave={change => onSave({ ...change, spaceId: target.spaceId })} open
    projectRootName={current ? projectRootName : undefined}
    space={space} />
}

/**
 * A document space's settings, each saved as it changes (docs/standards/design-system.md
 * → "Settings save as they change"): the name when it is left or Enter is
 * pressed, the description when typing rests, who it is for, restricted
 * editing and its people and agents when they are picked. A refused choice
 * goes back to what the space holds; Close is the only button.
 *
 * The API supplies the access-administration entitlement independently of the
 * ordinary content-write verdict. A writer may still edit the descriptive
 * fields without gaining control of restriction or membership.
 */
export const SpaceSettingsDialog = ({
  canManageAccess,
  focusName,
  onClose,
  onSave,
  open,
  projectRootName,
  space,
}: SpaceSettingsDialogProps) => {
  const { t } = useTranslation('knowledgeContent')
  const me = useOptionalAuthSession()?.me ?? null
  const isUoaSession = me?.auth.providerType === 'uoa'
  const agentsQuery = useAgents({ enabled: open && canManageAccess })
  const usersQuery = useUsers(open && canManageAccess && !isUoaSession)
  const teamMembersQuery = useTeamMembers(open && canManageAccess && isUoaSession)
  const userOptions: KnowledgeMemberOption[] = isUoaSession
    ? (teamMembersQuery.data ?? []).flatMap((member) => member.userId
        ? [{
            label: member.displayName ?? member.email ?? t('teamMember'),
            id: member.userId,
          }]
        : [])
    : (usersQuery.data ?? []).map((user) => ({ id: user.id, label: userDisplayLabel(user.displayName) }))

  // Built from the actual values, not the query wrapper's object identity:
  // what a refused choice goes back to, and what opening the dialog shows.
  const memberAgentKey = space.memberAgentIds.join('\u0000')
  const memberUserKey = space.memberUserIds.join('\u0000')
  const initialForm = useMemo(() => ({
    description: space.description ?? '',
    memberAgentIds: memberAgentKey ? memberAgentKey.split('\u0000') : [],
    memberUserIds: memberUserKey ? memberUserKey.split('\u0000') : [],
    name: space.name,
    visibility: space.visibility,
    writeRestricted: space.writeRestricted,
  }), [
    space.description,
    memberAgentKey,
    memberUserKey,
    space.name,
    space.visibility,
    space.writeRestricted,
  ])

  const [name, setName] = useState(space.name)
  const nameInput = useRef<HTMLInputElement>(null)
  const [description, setDescription] = useState(space.description ?? '')
  const [memberAgentIds, setMemberAgentIds] = useState<string[]>(space.memberAgentIds)
  const [memberUserIds, setMemberUserIds] = useState<string[]>(space.memberUserIds)
  const [writeRestricted, setWriteRestricted] = useState(space.writeRestricted)
  const [visibility, setVisibility] = useState<KnowledgeSpaceRecord['visibility']>(space.visibility)
  const [formError, setFormError] = useState<string | null>(null)
  const stored = useRef(initialForm)
  useEffect(() => { stored.current = initialForm }, [initialForm])

  const showAccess = (change: SpaceChange, rollback?: typeof initialForm) => {
    if (change.visibility) setVisibility(rollback?.visibility ?? change.visibility)
    if (change.writeRestricted !== undefined) setWriteRestricted(rollback?.writeRestricted ?? change.writeRestricted)
    if (change.memberUserIds) setMemberUserIds(rollback?.memberUserIds ?? change.memberUserIds)
    if (change.memberAgentIds) setMemberAgentIds(rollback?.memberAgentIds ?? change.memberAgentIds)
  }
  const autosave = useAutosave<SpaceChange>(async (change) => {
    // Retry re-enters here without the original choice event. Show the
    // submitted fields again, leaving any newer typing alone.
    showAccess(change)
    await onSave(change)
    // A queued request can fail before the previous write's refetch arrives.
    const held = stored.current
    stored.current = {
      ...held,
      visibility: change.visibility ?? held.visibility,
      writeRestricted: change.writeRestricted ?? held.writeRestricted,
      memberUserIds: change.memberUserIds ?? held.memberUserIds,
      memberAgentIds: change.memberAgentIds ?? held.memberAgentIds,
    }
  }, (change, error) => {
    setFormError(toFormErrors(error).formError ?? t('saveSpaceError'))
    showAccess(change, stored.current)
  })

  // Opening (or another space) starts from what the space holds. Not every
  // refetch: each change here refetches the space, and resetting then would
  // take back what was typed since — and a directory update once made the
  // first checkbox click flash and disappear.
  useEffect(() => {
    if (!open) return
    const opened = stored.current
    setName(opened.name)
    setDescription(opened.description)
    setMemberAgentIds(opened.memberAgentIds)
    setMemberUserIds(opened.memberUserIds)
    setWriteRestricted(opened.writeRestricted)
    setVisibility(opened.visibility)
    setFormError(null)
  }, [open, space.id])

  if (!open) return null

  const commitName = () => {
    const trimmed = name.trim()
    // A project's folder follows the project's name; an empty name is held.
    if (!projectRootName && trimmed && trimmed !== space.name) autosave.save({ name: trimmed })
  }
  const choose = (change: SpaceChange) => {
    setFormError(null)
    // Reflect a choice immediately even when it is queued behind another write.
    showAccess(change)
    autosave.save(change)
  }
  // Restricted editing always keeps the person restricting it among the editors.
  const withMe = (ids: string[], restricted = writeRestricted) => (restricted && me?.user.id
    ? Array.from(new Set([...ids, me.user.id])) : ids)

  return (
    <Dialog initialFocusRef={focusName ? nameInput : undefined} onClose={onClose} open={open}
      title={projectRootName ? t('projectFolderSettings', { name: projectRootName }) : t('spaceSettings')}>
      <div className="grid gap-4">
        <FormField
          error={!projectRootName && !name.trim() ? t('spaceNameRequired') : undefined}
          label={projectRootName ? t('projectFolder') : t('name')}
          required={!projectRootName}
        >
          <Input
            autoComplete="off"
            onBlur={commitName}
            onChange={(event) => {
              setName(event.target.value)
              setFormError(null)
            }}
            onKeyDown={(event) => { if (event.key === 'Enter') commitName() }}
            onFocus={focusName ? event => event.currentTarget.select() : undefined}
            readOnly={Boolean(projectRootName)}
            ref={nameInput}
            value={projectRootName ?? name}
          />
          {projectRootName ? (
            <p className="mt-1 text-xs text-[color:var(--tx3)]">
              {t('projectFolderFollowsName')}
            </p>
          ) : null}
        </FormField>

        <FormField label={t('description')}>
          <Textarea
            onBlur={autosave.flush}
            onChange={(event) => {
              setDescription(event.target.value)
              autosave.saveAfterRest({ description: event.target.value.trim() || null })
            }}
            placeholder={t('optionalDescription')}
            rows={3}
            value={description}
          />
        </FormField>

        {canManageAccess ? (
          <div className="grid gap-3">
            {/* Who the folder is *for*, which is the first question about it
                and, until now, the one this dialog could not answer: the value
                could be chosen at creation and never changed again, so a
                folder created private stayed private with no way back. */}
            <ChoiceGroup
              label={t('visibility')}
              onChange={(next) => choose({ visibility: next })}
              options={(['private', 'channel', 'team', 'project', 'organization'] as const).map((value) => ({
                value,
                label: t(`visibility.${value}`),
                description: t(`visibilityDescription.${value}`),
              }))}
              value={visibility}
              variant="card"
            />
            <div className="flex items-start justify-between gap-3">
              <span>
                <span className="block text-sm font-medium text-[color:var(--tx)]">{t('restrictEditing')}</span>
                <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">
                  {t('restrictEditingDescription')}
                </span>
              </span>
              <Switch
                checked={writeRestricted}
                label={t('restrictEditing')}
                onChange={(checked) => choose({
                  memberUserIds: withMe(memberUserIds, checked), writeRestricted: checked,
                })}
              />
            </div>
            <div className="grid gap-1.5">
              <SectionLabel size="sm">{t('peopleWithAccess')}</SectionLabel>
              <MemberChecklist
                directory="people"
                members={userOptions}
                onChange={(ids) => choose({ memberUserIds: withMe(ids) })}
                query={isUoaSession ? teamMembersQuery : usersQuery}
                selectedIds={memberUserIds}
              />
            </div>
            <div className="grid gap-1.5">
              <SectionLabel size="sm">{t('agentsWithAccess')}</SectionLabel>
              <MemberChecklist
                directory="agents"
                members={(agentsQuery.data ?? []).map((agent) => ({
                  agentVisibility: agent.visibility,
                  id: agent.id,
                  label: agent.name,
                }))}
                onChange={(ids) => choose({ memberAgentIds: ids })}
                query={agentsQuery}
                selectedIds={memberAgentIds}
              />
            </div>
          </div>
        ) : null}

        <FormActions>
          <SaveStatus error={formError} onRetry={autosave.retry} state={autosave.state} />
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
            {t('close')}
          </button>
        </FormActions>
      </div>
    </Dialog>
  )
}
