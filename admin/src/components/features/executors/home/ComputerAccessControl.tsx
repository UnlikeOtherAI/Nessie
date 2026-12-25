import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useRef } from 'react'
import { ApiClientError } from '@nessie/client-core'
import type { ExecutorSharingView } from '@nessie/schemas'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useExecutorSharing, useExecutorSharingChangeState, useUpdateExecutorSharing } from '../../../../facades/executors/sharing'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { computerPeoplePath } from '../../../../navigation/computers'
import { ContextMenu, type ContextMenuItem } from '../../../overlays/ContextMenu'
import { useContextMenu } from '../../../overlays/useContextMenu'
import { SkeletonBlock } from '../../../primitives/Skeleton'
import type { ComputerSummary } from './computers-home-model'
import { useComputerWords } from './computer-presentation'

type ComputerAccessControlProps = {
  computer: ComputerSummary
  teamId?: string
  teamName: string
}

/**
 * Who can use a computer besides the reader. The reader is its owner
 * (`yours`) or a person named on it, and so one of its audience — "You and 2
 * people" — or a team administrator, who is not.
 */
const audienceOf = (computer: ComputerSummary, sharing: ExecutorSharingView) => {
  const named = sharing.people.filter((person) => person.userId !== sharing.ownerUserId)
  const includesReader = computer.access.kind === 'yours' || computer.access.kind === 'person'
  return {
    includesReader,
    // A named reader is one of `named`, and the owner stands in their place.
    people: includesReader ? named.length : named.length + 1,
    projects: sharing.projects.length,
  }
}

/**
 * The Access column for a computer the reader administers: who can use it, in
 * words that are true — "Only you", "You and 2 people", "Everyone in Acme" —
 * as a menu with Just me, Everyone in the team and Manage people… (the
 * computer's People tab). Every change goes through the existing sharing
 * write. Readers the sharing read refuses see how it was shared with them.
 */
export const useComputerAudience = ({ computer, teamId, teamName }: ComputerAccessControlProps) => {
  const { t } = useTranslation('computersHome')
  const words = useComputerWords()
  const navigate = useOpenRoute()
  const sharing = useExecutorSharing(computer.id, teamId)
  const update = useUpdateExecutorSharing()
  const change = useExecutorSharingChangeState(computer.id, teamId)
  if (!teamId || (sharing.error instanceof ApiClientError && sharing.error.status === 403)) {
    return { kind: 'read' as const, sharing, t, summary: words.access(computer.access, teamName) }
  }
  if (sharing.isPending) return { kind: 'pending' as const, t, sharing }
  if (sharing.isError || !sharing.data) return { kind: 'error' as const, t, sharing }
  const data = sharing.data
  const audience = audienceOf(computer, data)
  const people = t('sharing.people', { count: audience.people })
  const projects = t('sharing.projects', { count: audience.projects })
  const both = audience.people > 0 && audience.projects > 0
  const others = both ? t('sharing.both', { people, projects }) : audience.projects ? projects : people
  const onlyOwner = !data.everyone && audience.people === 0 && audience.projects === 0
  const everyone = words.access({ kind: 'team' }, teamName)
  const summary = data.everyone ? everyone
    : onlyOwner ? t('sharing.onlyYou')
      : !audience.includesReader ? others
        : both ? t('sharing.youAndBoth', { people, projects }) : t('sharing.youAnd', { others })
  const write = (next: Parameters<typeof update.mutateAsync>[0]['change']) =>
    update.mutateAsync({ executorId: computer.id, teamId, change: next })
  // Just me is the owner's: the whole team, every named person and every
  // project come off, one write each, stopping at the first refusal.
  const justMe = async () => {
    if (data.everyone) await write({ kind: 'team', enabled: false })
    for (const person of data.people) {
      if (person.userId !== data.ownerUserId) await write({ kind: 'person', role: null, userId: person.userId })
    }
    for (const project of data.projects) await write({ kind: 'project', enabled: false, projectId: project.projectId })
  }
  const actions = [
    ...(computer.access.kind === 'yours' ? [{
      checked: onlyOwner, id: 'just-me', label: t('sharing.justMe'),
      onSelect: () => { if (!onlyOwner) void justMe().catch(() => undefined) },
    }] : []),
    { checked: data.everyone, id: 'everyone', label: everyone,
      onSelect: () => { if (!data.everyone) void write({ kind: 'team', enabled: true }).catch(() => undefined) } },
  ]
  const manage = { id: 'manage', label: t('sharing.manage'), onSelect: () => void navigate(computerPeoplePath(computer.id)) }
  return { kind: 'edit' as const, t, sharing, change, summary, actions, manage }
}

export const ComputerAccessControl = (props: ComputerAccessControlProps) => {
  const { computer } = props
  const model = useComputerAudience(props)
  const { t, sharing } = model
  const menu = useContextMenu()
  const button = useRef<HTMLButtonElement | null>(null)
  if (model.kind === 'read') {
    return <span className="whitespace-normal text-sm text-[color:var(--tx2)]">{model.summary}</span>
  }
  if (model.kind === 'pending') {
    return <div aria-label={t('sharing.loading')} role="status"><SkeletonBlock className="h-8 w-32 rounded-md" /></div>
  }
  // The control sits in a row that opens the computer; nothing pressed here
  // reaches the row, the menu included (React bubbles through its portal).
  const stop = (event: { stopPropagation: () => void }) => event.stopPropagation()
  if (model.kind === 'error') {
    return <div className="grid gap-1" onClick={stop}>
      <p className="text-xs text-[color:var(--danger)]" role="alert">{t('sharing.loadFailed')}</p>
      <button className="admin-button admin-button-secondary" onClick={() => void sharing.refetch()} type="button">
        {t('sharing.retry')}
      </button>
    </div>
  }
  const { actions, change, manage, summary } = model
  const items: ContextMenuItem[] = [
    ...actions.map(item => ({ ...item, kind: 'radio' as const })),
    { kind: 'separator' },
    { ...manage, kind: 'item' },
  ]
  return <div className="grid min-w-0 gap-1" onClick={stop}>
    <button
      aria-expanded={menu.anchor !== null}
      aria-haspopup="menu"
      aria-label={t('sharing.button', { access: summary, name: computer.name })}
      className={[
        '-ml-2 inline-flex min-h-8 max-w-full items-center gap-1 justify-self-start rounded-md px-2 text-sm',
        'text-[color:var(--tx2)] hover:bg-[color:var(--overlay)] hover:text-[color:var(--tx)]',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
        'disabled:opacity-60 pointer-coarse:min-h-11',
      ].join(' ')}
      data-testid="computer-access-button"
      disabled={Boolean(change?.pending || sharing.isFetching)}
      onClick={(event) => menu.openFor(event.currentTarget)}
      ref={button}
      type="button"
    >
      <span className="min-w-0 truncate">{summary}</span>
      <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
    </button>
    <ContextMenu
      anchor={menu.anchor}
      items={items}
      label={t('sharing.label', { name: computer.name })}
      onClose={menu.close}
      returnFocusRef={button}
    />
    {change?.error ? <p className="text-xs text-[color:var(--danger)]" role="alert">
      {formErrorMessage(change.error, t('sharing.saveFailed'))}
    </p> : null}
  </div>
}
