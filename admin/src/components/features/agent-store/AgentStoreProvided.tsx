import { ApiClientError } from '@nessie/client-core'
import type { NessieRecruitKey, NessieRecruitSummary } from '@nessie/schemas'
import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useHireNessieRecruit, useNessieRecruits } from '../../../facades/recruits/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useToasts } from '../../../providers/ToastProvider'
import { IdentityTile } from '../../primitives/IdentityTile'
import { Notice } from '../../primitives/Notice'
import { Section } from '../../shared/PageBody'
import { Row, RowList } from '../../shared/RowList'

/** The recruit's words; one case per key, so every key is a literal the translation lint checks. */
const recruitCopy = (key: NessieRecruitKey, t: TFunction<'recruits'>) => {
  switch (key) {
    case 'sales-director':
      return { name: t('recruit.salesDirector.name'), summary: t('recruit.salesDirector.summary') }
  }
}

const initialsOf = (name: string): string =>
  name.split(/\s+/u).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('')

/**
 * "Provided by Nessie": agents Nessie made for a job, which a team hires as
 * its own (docs/standards/nessie-recruits.md). Hire makes an ordinary shared
 * agent owned by the person pressing it and opens its page, where the setup
 * list says what it still needs; once the team has one, the row opens it.
 */
export const AgentStoreProvided = () => {
  const { t } = useTranslation('recruits')
  const recruits = useNessieRecruits()
  const hire = useHireNessieRecruit()
  const navigate = useOpenRoute()
  const { pushToast } = useToasts()
  const [error, setError] = useState<string | null>(null)
  const rows = recruits.data?.recruits ?? []
  if (rows.length === 0) return null

  const hireRecruit = (recruit: NessieRecruitSummary) => {
    setError(null)
    const { name } = recruitCopy(recruit.key, t)
    hire.mutate(recruit.key, {
      onError: (cause) => setError(cause instanceof ApiClientError && cause.code === 'RECRUIT_NAME_TAKEN'
        ? t('shelf.nameTaken', { name })
        : t('shelf.hireError')),
      onSuccess: (result) => {
        if (result.created) pushToast({ body: t('shelf.hired'), title: result.name })
        void navigate(`/admin/agents/${encodeURIComponent(result.agentId)}`)
      },
    })
  }

  return (
    <div className="mt-8" data-testid="agent-store-provided">
      <Section description={t('shelf.description')} title={t('shelf.title')}>
        <RowList label={t('shelf.title')}>
          {rows.map((recruit) => {
            const copy = recruitCopy(recruit.key, t)
            const leading = <IdentityTile fallback={{ kind: 'initials', text: initialsOf(copy.name) }}
              imageUrl={null} label={copy.name} size={32} />
            if (recruit.hiredAgentId) {
              return (
                <Row
                  data={{ 'data-recruit': recruit.key }}
                  href={`/admin/agents/${encodeURIComponent(recruit.hiredAgentId)}`}
                  key={recruit.key}
                  leading={leading}
                  subtitle={copy.summary}
                  title={copy.name}
                  trailing={<span className="text-xs text-[color:var(--tx3)]">{t('shelf.inTeam')}</span>}
                />
              )
            }
            return (
              <Row
                data={{ 'data-recruit': recruit.key }}
                key={recruit.key}
                leading={leading}
                subtitle={copy.summary}
                title={copy.name}
                trailing={recruit.canHire ? (
                  <button
                    className="admin-button admin-button-primary admin-button-compact"
                    data-testid={`recruit-hire-${recruit.key}`}
                    disabled={hire.isPending}
                    onClick={() => hireRecruit(recruit)}
                    type="button"
                  >
                    {hire.isPending ? t('shelf.hiring') : t('shelf.hire')}
                  </button>
                ) : undefined}
              />
            )
          })}
        </RowList>
        {error ? <Notice role="alert" size="sm" tone="danger">{error}</Notice> : null}
      </Section>
    </div>
  )
}
