import { faFileImport, faPlus } from '@fortawesome/free-solid-svg-icons'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { SkillListSourceSchema, type SkillListSource } from '@nessie/schemas'

import { useSkills } from '../../../facades/skills/hooks'
import { useScrollMemory } from '../../../hooks/useScrollMemory'
import { useTabParam } from '../../../navigation/useTabParam'
import { TabBar } from '../../primitives/TabBar'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { SkillImportDialog } from './SkillImportDialog'
import { SkillsTable } from './SkillsTable'

const SOURCES = SkillListSourceSchema.options
const DEFAULT_PAGE_SIZE = 25

/**
 * Admin › Skills: the organisation's directory on one strip — all, provided
 * by Nessie, custom — paged through the standard footer. New skill is the one
 * thing the screen exists for; Import sits beside it.
 */
export const SkillsList = () => {
  const { t } = useTranslation('skills')
  const navigate = useNavigate()
  const [source, setSource] = useTabParam<SkillListSource>('source', SOURCES, 'all')
  const skills = useSkills(source)
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [importOpen, setImportOpen] = useState(false)
  const scroll = useScrollMemory(`skills:list:${source}`)

  const rows = useMemo(() => skills.data ?? [], [skills.data])
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize))
  const current = Math.min(page, pageCount - 1)
  const pageRows = rows.slice(current * pageSize, current * pageSize + pageSize)
  const rangeStart = rows.length === 0 ? 0 : current * pageSize + 1
  const rangeEnd = Math.min((current + 1) * pageSize, rows.length)

  return (
    <div className="flex h-full flex-col">
      <ScreenHeader
        actions={[
          {
            icon: faFileImport,
            id: 'import-skill',
            label: t('list.import'),
            onSelect: () => setImportOpen(true),
            priority: 60,
          },
          {
            icon: faPlus,
            id: 'new-skill',
            label: t('list.newSkill'),
            onSelect: () => void navigate('/admin/skills/new'),
            primary: true,
            priority: 100,
          },
        ]}
        subtitle={<p className="text-sm text-[color:var(--tx3)]">{t(`list.tabs.${source}.description`)}</p>}
        tabs={(
          <TabBar
            ariaLabel={t('list.tabs.ariaLabel')}
            items={SOURCES.map((value) => ({ label: t(`list.tabs.${value}.label`), value }))}
            onChange={(next) => {
              setSource(next)
              setPage(0)
            }}
            value={source}
          />
        )}
        title={t('list.title')}
      />

      <div
        className="min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-4"
        onScroll={scroll.onScroll}
        ref={scroll.ref}
      >
        {skills.isError ? (
          <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('list.loadFailed')}</p>
        ) : (
          <SkillsTable
            emptyMessage={t(`list.tabs.${source}.empty`)}
            isLoading={skills.isPending}
            onOpen={(skillId) => void navigate(`/admin/skills/${skillId}`)}
            skills={pageRows}
          />
        )}
      </div>

      <PaginationFooter
        canNext={current < pageCount - 1}
        canPrevious={current > 0}
        className="px-6 py-3"
        label={rows.length === 0
          ? t('list.noSkills')
          : t('list.range', { start: rangeStart, end: rangeEnd, total: rows.length })}
        onPageChange={setPage}
        onPageSizeChange={(next) => {
          setPageSize(next)
          setPage(0)
        }}
        page={current}
        pageCount={pageCount}
        pageSize={pageSize}
      />

      <SkillImportDialog
        onClose={() => setImportOpen(false)}
        onImported={(skillId) => {
          setImportOpen(false)
          void navigate(`/admin/skills/${skillId}`)
        }}
        open={importOpen}
      />
    </div>
  )
}
