import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Recipient } from '../../../../lib/channel-compose-recipients'
import type { PairingSharing } from './usePairingSharing'
import { Icon } from '../../../primitives/icons'
import { Switch } from '../../../primitives/Switch'
import { FormActions, FormError } from '../../../shared/FormActions'
import { RecipientBar } from '../../../shared/RecipientBar'
import { QueryState } from '../../../shared/QueryState'
import { StepHeading } from '../../../shared/StepHeading'
import { OsGlyph } from './computer-glyphs'
import { useComputerWords } from './computer-presentation'
import type { ComputerOs } from './computers-home-model'

/** The computer an accepted code connected, as the last three steps follow it. */
export type AddConnection = {
  machineName: string
  /** Absent until the computer has said which platform it is. */
  os?: ComputerOs
  /**
   * `waiting` until it first answers; `slow` once that has taken about a
   * minute; `online` when it has; `cancelled` when the computer removed the
   * team before it ever answered.
   */
  state: 'cancelled' | 'online' | 'slow' | 'waiting'
  /** What it lets agents use, from its own report; null until that report is read. */
  shares: { folders: string[]; programs: string[] } | null
}

/** The computer a code names, as the person confirms it before it is claimed. No fingerprint is shown. */
export type FoundComputer = { machineName: string; os: ComputerOs }

const primary = 'admin-button admin-button-primary'
const secondary = 'admin-button admin-button-secondary'

/** The steps of this dialog use the shared step heading. */
export const Heading = StepHeading

/**
 * The computer a code names, before anything is claimed: its name and its
 * system, and one question — connect it to this team? A person who does not
 * recognise it uses another code instead. There is no fingerprint to compare.
 */
export const ConfirmStep = ({ busy, machine, onConnect, onOtherCode, os, teamName }: {
  busy: boolean
  machine: string
  onConnect: () => void
  onOtherCode: () => void
  os: ComputerOs
  teamName: string
}) => {
  const { t } = useTranslation('computersHome')
  const words = useComputerWords()
  return (
    <div className="grid gap-4" data-add-computer-confirm>
      <Heading text={t('add.confirm.text', { team: teamName })} title={t('add.confirm.title')} />
      <div className="flex items-center gap-3 rounded-lg border border-[color:var(--sep)] px-4 py-3">
        <span className="shrink-0 text-[color:var(--tx2)]"><OsGlyph os={os} /></span>
        <span className="grid min-w-0">
          <span className="truncate text-sm font-semibold text-[color:var(--tx)]">{machine}</span>
          <span className="text-xs text-[color:var(--tx3)]">{words.os(os)}</span>
        </span>
      </div>
      <p className="text-xs text-[color:var(--tx3)]">{t('add.confirm.notYours')}</p>
      <FormActions wrap>
        <button className={secondary} disabled={busy} onClick={onOtherCode} type="button">{t('add.confirm.otherCode')}</button>
        <button className={primary} disabled={busy} onClick={onConnect} type="button">
          {busy ? t('add.confirm.connecting') : t('add.confirm.connect')}
        </button>
      </FormActions>
    </div>
  )
}

/**
 * Testing the connection: the code was accepted, so the computer is added;
 * this waits for it to be heard from. Past about a minute it says what to
 * check on the computer, and lets the person keep waiting or go to its page.
 */
export const TestingStep = ({ connection, onClose, onKeepWaiting, onOpenComputer, onStartAgain }: {
  connection: AddConnection
  onClose: () => void
  onKeepWaiting: () => void
  onOpenComputer: () => void
  onStartAgain: () => void
}) => {
  const { t } = useTranslation('computersHome')
  const machine = connection.machineName
  if (connection.state === 'cancelled') {
    return (
      <div className="grid gap-4" role="status">
        <Heading text={t('add.testing.cancelled.text', { machine })} title={t('add.testing.cancelled.title', { machine })} />
        <FormActions wrap>
          <button className={secondary} onClick={onClose} type="button">{t('close')}</button>
          <button className={primary} onClick={onStartAgain} type="button">{t('add.testing.cancelled.again')}</button>
        </FormActions>
      </div>
    )
  }
  if (connection.state === 'slow') {
    return (
      <div className="grid gap-4" role="status">
        <Heading text={t('add.testing.slow.text')} title={t('add.testing.slow.title', { machine })} />
        <ul className="grid gap-2 rounded-lg border border-[color:var(--sep)] p-4 text-sm text-[color:var(--tx2)]">
          {(['stillOpen', 'awake'] as const).map((key) => (
            <li className="flex items-start gap-2" key={key}>
              <Icon className="mt-0.5 shrink-0 text-[color:var(--tx3)]" name="circleInfo" size="sm" />
              <span>{t(`add.testing.slow.${key}`, { machine })}</span>
            </li>
          ))}
        </ul>
        <FormActions wrap>
          <button className={secondary} onClick={onKeepWaiting} type="button">{t('add.testing.slow.wait')}</button>
          <button className={primary} onClick={onOpenComputer} type="button">{t('add.testing.slow.openComputer', { machine })}</button>
        </FormActions>
      </div>
    )
  }
  return (
    <div className="grid gap-4">
      <Heading text={t('add.testing.text')} title={t('add.testing.title', { machine })} />
      <div className="flex items-center gap-3 rounded-lg border border-[color:var(--sep)] px-4 py-3 text-sm text-[color:var(--tx2)]"
        role="status">
        <Icon className="animate-spin text-[color:var(--tx3)]" name="loader" size="md" />
        {t('add.testing.waiting', { machine })}
      </div>
      <FormActions wrap>
        <button className={secondary} onClick={onClose} type="button">{t('close')}</button>
      </FormActions>
    </div>
  )
}

const SharedLine = ({ items, label }: { items: string[]; label: string }) => {
  const { t } = useTranslation('computersHome')
  return (
    <li className="grid gap-0.5">
      <span className="text-sm font-medium text-[color:var(--tx)]">{label}</span>
      <span className="font-mono text-xs text-[color:var(--tx2)]">{items.length ? items.join('  ·  ') : t('add.connected.none')}</span>
    </li>
  )
}

/** It answered: a smile, its name, and what it lets agents use. */
export const ConnectedStep = ({ connection, onClose, onContinue }: {
  connection: AddConnection
  onClose: () => void
  onContinue: () => void
}) => {
  const { t } = useTranslation('computersHome')
  const words = useComputerWords()
  const machine = connection.machineName
  return (
    <div className="grid gap-4">
      <div className="grid justify-items-center gap-3 py-2 text-center" role="status">
        <span aria-hidden className="flex h-20 w-20 items-center justify-center rounded-full bg-[color:var(--success-soft)]
          text-[color:var(--success-text)]">
          <span className="scale-[2.4]"><Icon name="smile" size="lg" /></span>
        </span>
        <h3 className="text-lg font-semibold text-[color:var(--tx)]">{t('add.connected.title')}</h3>
        <p className="text-sm text-[color:var(--tx2)]">
          {t('add.connected.text', { machine, os: words.os(connection.os) })}
        </p>
      </div>
      {connection.shares ? (
        <>
          <ul className="grid gap-3 rounded-lg border border-[color:var(--sep)] p-4">
            <SharedLine items={connection.shares.folders} label={t('add.connected.folders')} />
            <SharedLine items={connection.shares.programs} label={t('add.connected.programs')} />
          </ul>
          <p className="text-xs text-[color:var(--tx3)]">{t('add.connected.change', { machine })}</p>
        </>
      ) : null}
      <FormActions wrap>
        <button className={secondary} onClick={onClose} type="button">{t('close')}</button>
        <button className={primary} onClick={onContinue} type="button">{t('add.connected.continue')}</button>
      </FormActions>
    </div>
  )
}

/** Share it now, or leave it for later: the whole team, or named people. */
export const ShareStep = ({ busy, machineName, onBusyChange, onFinished, sharing, teamName }: {
  busy: boolean
  machineName: string
  onBusyChange: (busy: boolean) => void
  onFinished: (destination: 'agents' | 'computer') => void
  sharing: PairingSharing
  teamName: string
}) => {
  const { t } = useTranslation('computersHome')
  const [everyone, setEveryone] = useState(false)
  const [people, setPeople] = useState<Recipient[]>([])
  const [failed, setFailed] = useState(false)
  const pending = people.filter(person => sharing.users.some(user => user.id === person.id))
  const addTeam = everyone && !sharing.everyone
  const chosen = addTeam || pending.length > 0
  const save = async () => {
    // The dialog also owns Escape, the scrim and the close button. Sharing
    // can take several writes and finishing it navigates to the computer.
    onBusyChange(true)
    setFailed(false)
    try {
      const saved = !chosen || await sharing.save({ everyone: addTeam, userIds: pending.map(person => person.id) })
      if (saved) onFinished('agents')
      else setFailed(true)
    } finally { onBusyChange(false) }
  }
  return <QueryState query={sharing.query} loadingLabel={t('sharing.loading')} errorLabel={t('sharing.loadFailed')}>
    {() => (
      <div className="grid gap-4">
        <Heading text={t('add.share.text')} title={t('add.share.title', { machine: machineName })} />
        <div className="grid gap-4 rounded-lg border border-[color:var(--sep)] p-4">
          <label className="flex items-center justify-between gap-3 text-sm text-[color:var(--tx)]">
            <span>{t('add.share.everyone', { team: teamName })}</span>
            <Switch checked={sharing.everyone || everyone} disabled={busy || sharing.everyone}
              label={t('add.share.everyone', { team: teamName })} onChange={setEveryone} />
          </label>
          <div className="border-t border-[color:var(--sep)] pt-4">
            <RecipientBar agents={[]} disabled={busy} label={t('add.share.people')} onChange={setPeople}
              placeholder={t('add.share.search')} recipients={pending} token={null} users={sharing.users} />
          </div>
        </div>
        <FormError>{failed ? t('add.share.failed') : null}</FormError>
        <p className="text-sm text-[color:var(--tx2)]">{t('add.share.next')}</p>
        <FormActions wrap>
          {chosen || busy || !sharing.onlyOwner ? null : (
            <button className={secondary} onClick={() => onFinished('computer')} type="button">{t('add.share.onlyMe')}</button>
          )}
          <button className={primary} disabled={busy} onClick={() => void save()} type="button">
            {busy ? t('add.share.saving') : t('add.share.save')}
          </button>
        </FormActions>
      </div>
    )}
  </QueryState>
}
