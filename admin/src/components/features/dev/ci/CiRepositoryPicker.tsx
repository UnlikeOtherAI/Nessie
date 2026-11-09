import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useGitHubCiRepositories } from '../../../../facades/github-ci/hooks'
import { Checkbox } from '../../../primitives/Checkbox'
import { Dialog } from '../../../shared/Dialog'
import { QueryState } from '../../../shared/QueryState'

export const CiRepositoryPicker = ({ open, selected, onChange, onClose }: {
  open: boolean; selected: string[]; onChange: (repositories: string[]) => void; onClose: () => void
}) => {
  const { t } = useTranslation('dev')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [search])
  const results = useGitHubCiRepositories(query, open)
  const found = results.isError ? [] : results.data?.repositories ?? []
  const choices = [...new Set([...selected, ...found])]
  return <Dialog open={open} onClose={onClose} title={t('ciPage.repositories')}>
    <div className="grid min-w-0 gap-4">
      <label className="grid gap-2 text-sm">{t('ciPage.searchRepositories')}
        <input className="admin-input min-h-11" onChange={event => setSearch(event.target.value)}
          placeholder={t('ciPage.searchPlaceholder')} type="search" value={search} />
      </label>
      <p className="text-sm text-[color:var(--tx2)]">{t('ciPage.repositoryHint')}</p>
      {query.length >= 2 ? <QueryState className="github-ci-query py-8" query={results}
        errorLabel={t('ciPage.searchError')}
        loadingLabel={t('ciPage.searching')} isEmpty={!found.length} emptyLabel={t('ciPage.noRepositories')}>
        {() => results.data?.incomplete ? <p className="text-sm">{t('ciPage.searchIncomplete')}</p> : null}
      </QueryState> : null}
      <div className="grid max-h-[45dvh] gap-1 overflow-y-auto break-all">
        {choices.map(name => <Checkbox key={name} label={name} target="touch" checked={selected.includes(name)}
          disabled={!selected.includes(name) && selected.length >= 200}
          onChange={checked => onChange(checked ? [...selected, name].sort()
            : selected.filter(item => item !== name))} />)}
      </div>
      <div className="flex justify-end"><button className="admin-button admin-button-primary min-h-11"
        onClick={onClose} type="button">{t('ciPage.done')}</button></div>
    </div>
  </Dialog>
}
