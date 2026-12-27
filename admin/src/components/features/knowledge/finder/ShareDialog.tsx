import { userDisplayLabel } from '../../../../lib/user-display-label'
import { pageLink } from '../../../../lib/document-link'
import { useRef, useState } from 'react'
import { KNOWLEDGE_ICONS, KnowledgeGlyph } from '../knowledge-icons'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageShareAccess, KnowledgePageShareRecord } from '@nessie/schemas'
import { DocumentPublicLinkSection, publicLinkOpens, sharedAsWebPage } from '../DocumentPublicLinkSection'
import { useDocumentPublicLink } from '../../../../facades/knowledge/public-links'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { claimError } from '../../../../lib/claimed-errors'
import { useUsers } from '../../../../facades/users/hooks'
import { useTeamMembers } from '../../../../facades/users/team-members'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { Dialog } from '../../../shared/Dialog'
import { FormError } from '../../../shared/FormActions'
import { Popover } from '../../../overlays/Popover'
import { PersonPicker, type PersonOption } from '../../../shared/PersonPicker'
import { QueryState } from '../../../shared/QueryState'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { UserAvatar } from '../../../shared/UserAvatar'
import {
  useAddPageShare,
  usePageShares,
  useRemovePageShare,
  useSetPageShareAccess,
} from './share-hooks'
import { shareIntroSentence, sharedSearchSentence, shareLevelLabel, type ShareSubjectKind } from './sharing-copy'

/**
 * Share — the one surface in the Finder that actually grants access
 * (menus-and-dialogs.md §4.1).
 *
 * **There is no approval step, by design and by the owner's instruction.**
 * Picking a person writes the grant and the recipient has it on their next
 * read. The agent publication gate (`knowledge.page.publish`) is a different
 * mechanism for a different actor and is never involved here; the sentence
 * under the title says so on screen, every time, so the person granting is
 * never surprised by what they just did.
 *
 * There is no Save button either: the dialog *is* the state. Every control
 * writes on use and the list below is the record of what happened, which is
 * why an error lands under the picker rather than beside a submit nobody
 * pressed.
 */

type ShareDialogProps = {
  onClose: () => void
  open: boolean
  pageId: string
  spaceId?: string
  subjectKind: ShareSubjectKind
  title: string
}

const levelOptions = (translate: (key: string) => string) => [
  { description: translate('shareViewDescription'), label: translate('shareCanView'), value: 'view' as const },
  { description: translate('shareEditDescription'), label: translate('shareCanEdit'), value: 'edit' as const },
]

/** One grantee: who they are, and the level button that changes or revokes it. */
const ShareRow = ({
  disabled,
  name,
  onRemove,
  onSetAccess,
  share,
  token,
}: {
  disabled: boolean
  name: string
  onRemove: () => void
  onSetAccess: (access: KnowledgePageShareAccess) => void
  share: KnowledgePageShareRecord
  token: string | null
}) => {
  const { t } = useTranslation('knowledgeFinder')
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)

  return (
    <li className="flex items-center gap-2 py-1" data-testid="share-row">
      <UserAvatar displayName={name} size={20} token={token} userId={share.granteeUserId} />
      <span className="min-w-0 flex-1 truncate text-sm text-[color:var(--tx)]">{name}</span>
      <button
        aria-haspopup="menu"
        disabled={disabled}
        className="flex items-center gap-1 rounded px-2 py-1 text-[color:var(--tx2)] hover:bg-[color:var(--overlay-weak)]"
        onClick={() => setOpen((value) => !value)}
        ref={buttonRef}
        type="button"
      >
        {/* The size goes on the span: an unlayered `button { font: inherit }`
            outranks a layered `text-xs` on the control itself. */}
        <span className="text-xs">{shareLevelLabel(share.access)}</span>
        <KnowledgeGlyph className="h-2.5 w-2.5" icon={KNOWLEDGE_ICONS.chevronDown} />
      </button>
      <Popover
        anchorRef={buttonRef}
        className="min-w-[180px] rounded-[var(--radius-md)] border border-[color:var(--sep)] bg-[color:var(--panel)] py-1 shadow-[0_16px_40px_var(--scrim-strong)]"
        label={t('accessFor', { name })}
        layer="modal"
        onClose={() => setOpen(false)}
        open={open && !disabled}
        placement="bottom-end"
        role="menu"
      >
        {levelOptions(t).map((option) => (
          <button
            aria-checked={share.access === option.value}
            className="flex w-full items-center px-3 py-2 text-left text-[color:var(--tx)] hover:bg-[color:var(--accent)] hover:text-[color:var(--on-accent)]"
            key={option.value}
            onClick={() => {
              setOpen(false)
              onSetAccess(option.value)
            }}
            role="menuitemradio"
            type="button"
          >
            <span className="text-sm">{option.label}</span>
          </button>
        ))}
        <div className="my-1 h-px bg-[color:var(--sep)]" role="separator" />
        <button
          className="flex w-full items-center px-3 py-2 text-left text-[color:var(--danger-text)] hover:bg-[color:var(--danger)] hover:text-[color:var(--on-accent)]"
          onClick={() => {
            setOpen(false)
            onRemove()
          }}
          role="menuitem"
          type="button"
        >
          <span className="text-sm">{t('sharingRemove')}</span>
        </button>
      </Popover>
    </li>
  )
}

export const ShareDialog = ({
  onClose,
  open,
  pageId,
  spaceId,
  subjectKind,
  title,
}: ShareDialogProps) => {
  const { t } = useTranslation('knowledgeFinder')
  const { t: documentsT } = useTranslation('knowledgeContent')
  // Optional on purpose: this dialog is rendered in isolation by its own
  // suite, and a hook that throws outside the provider would make the copy
  // untestable without a whole signed-in shell around it.
  const session = useOptionalAuthSession()
  const me = session?.me ?? null
  const token = session?.token ?? null
  const isUoaSession = me?.auth.providerType === 'uoa'
  const usersQuery = useUsers(open && !isUoaSession)
  const teamMembersQuery = useTeamMembers(open && isUoaSession)
  const directory = isUoaSession ? teamMembersQuery : usersQuery
  const sharesQuery = usePageShares(pageId, open)
  const publicLink = useDocumentPublicLink(open ? pageId : undefined)
  const addShare = useAddPageShare()
  const setAccess = useSetPageShareAccess()
  const removeShare = useRemovePageShare()

  // A form field, so `useState` rather than a URL param: the answer is used by
  // the next pick and thrown away, and a param would outlive the dialog.
  const [level, setLevel] = useState<KnowledgePageShareAccess>('view')
  const [formError, setFormError] = useState<string | undefined>()
  const [internalCopy, setInternalCopy] = useState<'copied' | 'failed' | null>(null)
  const copyInternal = async () => {
    if (!spaceId) return
    try {
      await navigator.clipboard.writeText(pageLink(spaceId, pageId, subjectKind === 'folder'))
      setInternalCopy('copied')
    } catch {
      setInternalCopy('failed')
    }
  }

  const people: PersonOption[] = isUoaSession
    ? (teamMembersQuery.data ?? []).flatMap((member) => (member.userId
      ? [{ id: member.userId, name: member.displayName ?? member.email ?? 'Team member' }]
      : []))
    : (usersQuery.data ?? []).map((user) => ({ id: user.id, name: userDisplayLabel(user.displayName) }))

  // Adding an existing grantee can change their access. Wait for this page's
  // current list before offering names, including after a grant is updated.
  const accessRead = {
    isLoading: directory.isPending || sharesQuery.isPending,
    isError: directory.isError || sharesQuery.isError,
    refetch: () => {
      if (directory.isError) void directory.refetch()
      if (sharesQuery.isError) void sharesQuery.refetch()
    },
  }
  const busy = accessRead.isLoading || accessRead.isError || sharesQuery.isFetching
    || addShare.isPending || setAccess.isPending || removeShare.isPending
  const shares = sharesQuery.data ?? []
  const nameFor = (userId: string): string =>
    people.find((person) => person.id === userId)?.name ?? 'Someone'

  const granted = new Set(shares.map((share) => share.granteeUserId))
  const options = busy ? [] : people.filter((person) => person.id !== me?.user.id && !granted.has(person.id))

  const onError = (error: unknown) => {
    claimError(error)
    setFormError(formErrorMessage(error, t('accessChangeFailed')))
  }
  const add = (person: PersonOption) => {
    if (busy) return
    setFormError(undefined)
    addShare.mutate({ access: level, granteeUserId: person.id, pageId, spaceId }, { onError })
  }
  const change = (granteeUserId: string, access: KnowledgePageShareAccess | null) => {
    if (busy) return
    setFormError(undefined)
    const target = { granteeUserId, pageId, spaceId }
    if (access === null) removeShare.mutate(target, { onError })
    else setAccess.mutate({ ...target, access }, { onError })
  }

  const linkKnown = publicLink.isSuccess && !publicLink.isFetching
  const linkOpen = linkKnown && publicLinkOpens(publicLink.data)
  const onlyOwner = !shares.length && publicLink.data?.link?.download?.mode !== 'email'
  const summary = !linkKnown || busy ? null
    : onlyOwner ? (linkOpen ? documentsT('publicLinks.youAndLink') : t('onlyYouSoFar'))
      : linkOpen ? documentsT('publicLinks.alsoPublic') : null
  const webPage = sharedAsWebPage(subjectKind, title)
  const byLink = open ? <DocumentPublicLinkSection first={webPage} key={pageId} kind={subjectKind} pageId={pageId}
    read={publicLink} /> : null
  const copyInternalLink = spaceId ? (
    <button className={`admin-button admin-button-secondary ${webPage ? 'admin-button-compact justify-self-start' : ''}`}
      onClick={() => void copyInternal()} type="button">
      {documentsT('publicLinks.copyInternalLink')}
    </button>
  ) : null
  const internalCopied = internalCopy ? <p className="text-sm" role="status">
    {documentsT(internalCopy === 'copied' ? 'shareLinkCopied' : 'shareLinkFailed')}
  </p> : null

  return (
    <Dialog largeClose onClose={onClose} open={open} title={documentsT('publicLinks.shareTitle', { title })}>
      <div className="grid gap-4">
        {webPage ? byLink : null}
        <p className="text-sm text-[color:var(--tx2)]" data-testid="share-intro">
          {shareIntroSentence(subjectKind)}
        </p>

        <div className="grid gap-2">
          <ChoiceGroup
            label={t('shareAccess')}
            onChange={setLevel}
            options={levelOptions(t)}
            value={level}
          />
          <PersonPicker
            disabled={busy}
            label={t('peopleToShareWith')}
            layer="modal"
            onSelect={add}
            options={options}
            placeholder={t('addPerson')}
          />
          <FormError>{formError}</FormError>
        </div>

        <div className="grid gap-1.5">
          <SectionLabel size="sm">{t('hasAccess')}</SectionLabel>
          <QueryState className="py-2" errorLabel={t('accessLoadFailed')} loadingLabel={t('readingMembers')}
            query={accessRead} retryLabel={t('retryAccess')}>
            {() => <ul>
              <li className="flex items-center gap-2 py-1">
                <UserAvatar
                  displayName={me?.user.displayName ?? 'You'}
                  size={20}
                  token={token}
                  userId={me?.user.id}
                />
                <span className="min-w-0 flex-1 truncate text-sm text-[color:var(--tx)]">
                  {`${me?.user.displayName ?? 'You'} — ${t('owner')}`}
                </span>
              </li>
              {shares.map((share) => (
                <ShareRow
                  disabled={busy}
                  key={share.granteeUserId}
                  name={nameFor(share.granteeUserId)}
                  onRemove={() => change(share.granteeUserId, null)}
                  onSetAccess={(access) => change(share.granteeUserId, access)}
                  share={share}
                  token={token}
                />
              ))}
            </ul>}
          </QueryState>
          {summary ? <p className="text-sm text-[color:var(--tx3)]">{summary}</p> : null}
          {webPage ? <>{copyInternalLink}{internalCopied}</> : null}
        </div>

        {/* The honest limit, said at both levels: a shared page opens from
            Shared with me and is not in the recipient's search. */}
        <p className="text-xs text-[color:var(--tx3)]" data-testid="share-search-note">
          {sharedSearchSentence()}
        </p>
        {webPage ? null : <>{byLink}{internalCopied}</>}
      </div>

      <div className="flex flex-wrap justify-end gap-2 pt-5">
        {webPage ? null : copyInternalLink}
        <button className="admin-button admin-button-primary" onClick={onClose} type="button">
          {t('done')}
        </button>
      </div>
    </Dialog>
  )
}
