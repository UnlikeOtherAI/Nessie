import { useTranslation } from 'react-i18next'

import { Notice } from '../../../primitives/Notice'
import { Heading } from '../../executors/home/AddComputerConnectSteps'
import type { AddProgress } from './add-contacts-model'

/** Adding: a bar that moves, the count, and what closing the dialog would do. */
export const AddingBody = ({ progress }: { progress: AddProgress }) => {
  const { t, i18n } = useTranslation('commsCrm')
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const done = progress.added + progress.failed
  return (
    <div className="grid gap-4">
      <Heading text={t('add.adding.text')} title={t('add.adding.title', { count: progress.total, shown: number(progress.total) })} />
      <progress
        aria-label={t('add.adding.title', { count: progress.total, shown: number(progress.total) })}
        className="h-2 w-full"
        max={Math.max(1, progress.total)}
        style={{ accentColor: 'var(--accent)' }}
        value={done}
      />
      <p className="text-sm text-[color:var(--tx3)]" role="status">
        {t('add.adding.progress', { added: number(done), total: number(progress.total) })}
      </p>
    </div>
  )
}

/**
 * Done: how many are in, where they are, and — only when it happened — how
 * many are not and where to see them.
 */
export const DoneBody = ({ listName, onSeeFailed, progress }: {
  listName: string | null
  onSeeFailed: () => void
  progress: AddProgress
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  return (
    <div className="grid gap-4">
      <Heading
        text={listName ? t('add.done.inList', { list: listName }) : t('add.done.inContacts')}
        title={t('add.done.title', { count: progress.added, shown: number(progress.added) })}
      />
      {progress.failed > 0 ? (
        <Notice tone="warning">
          {t('add.done.failed', { count: progress.failed, shown: number(progress.failed) })}{' '}
          <button className="font-medium underline" onClick={onSeeFailed} type="button">{t('add.done.seeFailed')}</button>
        </Notice>
      ) : null}
    </div>
  )
}
