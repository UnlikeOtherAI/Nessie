import { useState } from 'react'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import type { useComputersScreen } from '../../ComputersPage'
import { useComputerPairing } from '../../../components/features/executors/home/AddComputerDialog'
import { COMPUTER_DOWNLOADS, COMPUTER_SETUP_GUIDE_URL, DOWNLOAD_PAGE_URL } from '../../../components/features/executors/home/computer-downloads'
import { useComputerWords } from '../../../components/features/executors/home/computer-presentation'
import { usesCustomNessieServer } from '../../../components/features/executors/home/OpenNessieComputer'
import { useAddComputer } from '../../../components/features/executors/home/useAddComputer'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'

export type ComputerList = ReturnType<typeof useComputersScreen>

const plain = (value: string) => value.replace(/<\/?(strong|code)>/g, '')

export function setupItems({ t }: ComputerList) {
  const items: AdminItem[] = [
    { id: 'install', kind: 'row', label: t('steps.install'), detail: [
      t('install.intro.lead'), plain(t('install.intro.app')), t('install.intro.choose'), t('install.phone'),
    ].join('\n\n') },
  ]
  for (const os of ['mac', 'windows'] as const) {
    const file = COMPUTER_DOWNLOADS[os === 'mac' ? 'macos' : os]
    if (file) items.push({ id: os, kind: 'row', label: t(`download.${os}.label`),
      detail: t(`download.${os}.requirement`), run: () => void openExternalUrl(file.url) })
  }
  items.push({ id: 'other', kind: 'row', label: t('download.page'), run: () => void openExternalUrl(DOWNLOAD_PAGE_URL) },
    { id: 'setup', kind: 'row', label: t('add.installed.guide'), run: () => void openExternalUrl(COMPUTER_SETUP_GUIDE_URL) })
  return items
}

export function ComputerPairing({ model, frame }: { model: ComputerList; frame: AccountFrame }) {
  const { t, nessieAddress, linkedCode, teamName, finished } = model
  const words = useComputerWords()
  const flow = useAddComputer(nessieAddress)
  const { connection, found, executorId, users } = flow
  const { step, setStep, busy, refusal, setRefusal, showInstall, setShowInstall, accept } =
    useComputerPairing({ connection, initialCode: linkedCode ?? undefined, onLookUpCode: flow.lookUpCode })
  const [everyone, setEveryone] = useState(false)
  const [people, setPeople] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const items: AdminItem[] = []
  const heading = (label: string, detail: string) => items.push({ id: 'heading', kind: 'row', label, detail })
  const button = (id: string, label: string, run: () => void, primary = false) =>
    items.push({ id, kind: 'button', label, run, primary, disabled: busy || saving })
  const close = () => { if (!busy && !saving) model.close() }
  if (step === 'installed') {
    heading(t('add.installed.title'), t('add.installed.text'))
    button('installed', t('add.installed.yes'), () => setStep('code'), true)
    if (showInstall) items.push(...setupItems(model))
    else button('download', t('add.installed.notYet'), () => setShowInstall(true))
  } else if (step === 'code') {
    const custom = usesCustomNessieServer(nessieAddress)
    heading(t('add.code.title'), [t('add.code.text'), t('add.code.steps.open'), t('add.code.steps.addTeam'),
      ...(custom ? [t('add.code.steps.address').replace('<addr/>', () => nessieAddress)] : []),
      t('add.code.steps.copy'), t('add.code.cli')].map(plain).join('\n\n'))
    if (custom) items.push({ id: 'address', kind: 'code', value: nessieAddress,
      label: t('copyAddress', { address: nessieAddress }), copy: t('copy'), copied: t('copied') })
    button('enter', t('add.code.next'), () => setStep('enter'), true)
    button('back', t('back'), () => setStep('installed'))
  } else if (step === 'enter') {
    if (found) {
      heading(t('add.confirm.title'), t('add.confirm.text', { team: teamName }))
      items.push({ id: 'machine', kind: 'row', label: found.machineName, detail: words.os(found.os) },
        { id: 'check', kind: 'notice', label: t('add.confirm.notYours'), tone: 'warning' })
    } else heading(t('add.enter.title'), t('add.enter.text'))
    if (refusal) items.push({ id: 'refusal', kind: 'notice', label: t(`add.refusal.${refusal}`), tone: 'danger' })
    if (found) {
      button('connect', busy ? t('add.confirm.connecting') : t('add.confirm.connect'), () => void accept(flow.connectFound), true)
      button('other-code', t('add.confirm.otherCode'), () => { flow.forgetFound(); setRefusal(null) })
    } else {
      items.push({ id: 'entry', kind: 'secret', form: 'lookup', label: t('add.enter.label'), limit: 9, required: true },
        { id: 'lookup', kind: 'submit', form: 'lookup', primary: true, disabled: busy,
          label: busy ? t('add.enter.checking') : t('add.enter.next'), run: fields => {
            const value = fields.entry!.replace(/\s/g, '')
            if (!/^\d{8}$/.test(value)) setRefusal('invalid')
            else void accept(() => flow.lookUpCode(value), 'enter')
          } })
      button('back', t('back'), () => { setStep('code'); setRefusal(null) })
    }
  } else if (connection && executorId) {
    const { machineName: machine, shares } = connection
    if (step === 'testing') {
      if (connection.state === 'cancelled') {
        heading(t('add.testing.cancelled.title', { machine }), t('add.testing.cancelled.text', { machine }))
        button('again', t('add.testing.cancelled.again'), () => { flow.forgetFound(); setStep('code') }, true)
      } else if (connection.state === 'slow') {
        heading(t('add.testing.slow.title', { machine }), [t('add.testing.slow.text'),
          t('add.testing.slow.stillOpen', { machine }), t('add.testing.slow.awake', { machine })].join('\n'))
        button('wait', t('add.testing.slow.wait'), flow.keepWaiting, true)
        button('open', t('add.testing.slow.openComputer', { machine }), () => finished(executorId, 'computer'))
      } else {
        heading(t('add.testing.title', { machine }), t('add.testing.text'))
        items.push({ id: 'waiting', kind: 'loading', label: t('add.testing.waiting', { machine }) })
      }
    } else if (step === 'connected') {
      heading(t('add.connected.title'), t('add.connected.text', { machine, os: words.os(connection.os) }))
      if (shares) {
        for (const id of ['folders', 'programs'] as const) items.push({ id, kind: 'row',
          label: t(`add.connected.${id}`), detail: shares[id].join(' · ') || t('add.connected.none') })
        items.push({ id: 'change', kind: 'notice', label: t('add.connected.change', { machine }) })
      }
      button('share', t('add.connected.continue'), () => setStep('share'), true)
    } else {
      heading(t('add.share.title', { machine }), t('add.share.text'))
      items.push({ id: 'everyone', kind: 'switchRow', checked: everyone, label: t('add.share.everyone', { team: teamName }),
        run: saving ? undefined : () => setEveryone(!everyone) },
      { id: 'search', kind: 'field', form: 'search', value: search, label: t('add.share.people'),
        placeholder: t('add.share.search'), run: fields => setSearch(fields.search!) })
      const selected = users.filter(user => people.includes(user.id)).map(user => user.id)
      for (const user of users) {
        const label = [user.displayName, user.email].filter(Boolean).join(' · ')
        const checked = selected.includes(user.id)
        if (!checked && !label.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) continue
        items.push({ id: user.id, kind: 'switchRow', checked, label, run: saving ? undefined : () =>
          setPeople(checked ? selected.filter(id => id !== user.id) : [...selected, user.id]) })
      }
      if (failed) items.push({ id: 'failed', kind: 'notice', label: t('add.share.failed'), tone: 'danger' })
      items.push({ id: 'next', kind: 'notice', label: t('add.share.next') })
      const chosen = everyone || selected.length > 0
      if (!chosen) button('skip', t('add.share.onlyMe'), () => finished(executorId, 'computer'))
      button('save', saving ? t('add.share.saving') : t('add.share.save'), async () => {
        setSaving(true)
        setFailed(false)
        try {
          if (!chosen || await flow.share({ everyone, userIds: selected })) finished(executorId, 'agents')
          else setFailed(true)
        } finally { setSaving(false) }
      }, true)
    }
  }
  button('close', t('close'), close)
  return <AdminContent {...frame} sheet={{ title: t('add.title'), items, close }} />
}
