import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { TeamPickerSheet } from '../../../components/NativeTeamPicker'
import { randomBytes } from '../../../lib/random-bytes'
import type { TeamPickerProps } from '../../services'
import { signInCopy } from '../copy'
import type { Entrance } from '../entrance'
import { TeamList } from '../team-list'

type Props = TeamPickerProps & {
  entrance: Entrance
  app: 'nessie' | 'family'
  report(error: unknown): void
}

const NO_LIST = { subscribe: () => () => undefined, snapshot: () => null }

/** The teams of every account of this device, in the platform's own sheet. */
export function TeamPickerScreen({ app, core, entrance, locale, onClose, open, presentation, report }: Props) {
  const list = useMemo(() => open ? new TeamList({
    owner: Array.from(randomBytes(8), byte => byte.toString(16).padStart(2, '0')).join(''),
    core, entrance, app, copy: signInCopy(locale), report, close: onClose,
  }) : null, [app, core, entrance, locale, onClose, open, report])
  const snapshot = useSyncExternalStore(list?.subscribe ?? NO_LIST.subscribe, list?.getSnapshot ?? NO_LIST.snapshot)
  useEffect(() => { void list?.load() }, [list])
  return (
    <TeamPickerSheet snapshot={snapshot} presentation={presentation} language={locale}
      onAction={({ id, owner, revision }) => { if (owner === snapshot?.owner) list?.press(id, revision) }} />
  )
}
