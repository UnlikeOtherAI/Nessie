import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { ComputersTable } from '../../../components/features/executors/home/ComputersTable'
import { useComputerSummaries } from '../../../components/features/executors/home/useComputersHomeData'
import { Popover } from '../../../components/overlays/Popover'
import { Section } from '../../../components/shared/PageBody'
import { QueryState } from '../../../components/shared/QueryState'
import { useExecutors } from '../../../facades/executors/hooks'
import { activeTeam } from '../../../lib/teams'
import { computerPath } from '../../../navigation/computers'
import { usePrewarm } from '../../../navigation/prewarm'
import { useAuthSession } from '../../../providers/AuthSessionProvider'

/** A computer's Sharing tab, where a project is added to its audience. */
const sharingPath = (executorId: string): string => `/admin/computers/${executorId}?tab=sharing`

/**
 * "Share a computer" is a list of the machines the reader paired — the pairing
 * owner always administers a machine, so each of these is one they can share —
 * and each opens that computer's Sharing tab. A machine somebody else shared
 * with them as an administrator is reached through All computers.
 */
const ShareComputerMenu = () => {
  const { t } = useTranslation('projects')
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const executorsQuery = useExecutors()
  const mine = (executorsQuery.data ?? []).filter((executor) => executor.pairedByViewer === true)
  const close = () => setOpen(false)
  const itemClass = 'block rounded-md px-3 py-2 text-sm text-[color:var(--tx)] hover:bg-[color:var(--overlay-weak)]'

  return (
    <>
      <button
        aria-expanded={open}
        aria-haspopup="menu"
        className="admin-button admin-button-primary"
        onClick={() => setOpen((value) => !value)}
        ref={triggerRef}
        type="button"
      >
        {t('projectSettings.computers.share')}
      </button>
      <Popover
        anchorRef={triggerRef}
        className="w-[min(20rem,calc(100vw-2rem))] rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-1 shadow-lg"
        label={t('projectSettings.computers.share')}
        onClose={close}
        open={open}
        placement="bottom-end"
        role="menu"
      >
        {mine.length === 0 ? (
          <p className="px-3 py-2 text-xs text-[color:var(--tx3)]">
            {t('projectSettings.computers.noPaired')}
          </p>
        ) : (
          mine.map((executor) => (
            <Link className={itemClass} key={executor.id} onClick={close} role="menuitem" to={sharingPath(executor.id)}>
              {executor.label}
            </Link>
          ))
        )}
        <div className="my-1 border-t border-[color:var(--sep)]" role="separator" />
        <Link className={itemClass} onClick={close} role="menuitem" to="/admin/computers">
          {t('projectSettings.computers.all')}
        </Link>
      </Popover>
    </>
  )
}

/**
 * Settings › Computers: the machines shared with this project or with its
 * whole team. It was the project's Computers section — a read-only list whose
 * only action left the project — and is now a section of Settings, beside the
 * rest of what configures the project. Sharing itself stays on the computer
 * (docs/standards/executor-sharing.md), so the rows and the menu open it.
 */
export const ProjectComputersSection = ({ projectId }: { projectId: string }) => {
  const { t } = useTranslation('projects')
  const { t: words } = useTranslation('computersHome')
  const { me } = useAuthSession()
  const navigate = useNavigate()
  const prewarm = usePrewarm()
  const executorsQuery = useExecutors(projectId)
  const summaries = useComputerSummaries()

  return (
    <Section
      actions={<ShareComputerMenu />}
      description={t('projectSettings.computers.description')}
      title={t('projectSettings.computers.title')}
    >
      <QueryState
        errorLabel={t('projectSettings.computers.loadError')}
        loadingLabel={t('projectSettings.computers.loading')}
        query={executorsQuery}
      >
        {() => (
          <ComputersTable
            computers={summaries(executorsQuery.data ?? [])}
            empty={<p className="py-12 text-center text-sm text-[color:var(--tx3)]">{t('projectSettings.computers.empty')}</p>}
            now={Date.now()}
            onOpen={(id) => void navigate(computerPath(id))}
            onPrewarm={(id) => prewarm(computerPath(id))}
            teamName={activeTeam(me)?.label ?? words('team.yours')}
          />
        )}
      </QueryState>
    </Section>
  )
}
