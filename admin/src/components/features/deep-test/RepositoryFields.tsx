import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Checkbox } from '../../primitives/Checkbox'
import { Icon } from '../../primitives/icons'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import type { RepositoryHost } from '../../../lib/deep-test-model'
import { useDeepTestWords } from './deep-test-words'
import type { RepositoryForm, RepositoryValue } from './repository-form'

/**
 * Where the code is and how DeepTest may read it. Every host works the same way, with an address and a
 * token that can read that one repository: a team's GitHub connection never hands its own access to
 * another service.
 */
export const RepositoryFields = ({ disabled = false, onChange, tokenKept = false, tokenNeeded, value }: {
  disabled?: boolean
  onChange: (value: RepositoryValue) => void
  /** A token is stored for this repository, so the field may stay empty. */
  tokenKept?: boolean
  tokenNeeded: boolean
  value: RepositoryValue
}) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const set = (change: Partial<RepositoryValue>) => onChange({ ...value, ...change })
  const note = tokenKept ? t('repository.tokenKept') : tokenNeeded ? null : t('repository.tokenOptional')
  return (
    <div className="grid gap-4" data-testid="deep-test-repository-fields">
      <ChoiceGroup label={t('new.repository.host')} labelHidden onChange={(host) => set({ host })} options={[
        { description: t('new.repository.githubText'), disabled, label: words.host('github'), value: 'github' },
        { description: t('new.repository.gitlabText'), disabled, label: words.host('gitlab'), value: 'gitlab' },
        { description: t('new.repository.gitText'), disabled, label: words.host('git'), value: 'git' },
      ]} value={value.host} variant="card" />
      <FormField help={t('new.repository.addressHelp')} label={t('new.repository.address')} required>
        <Input autoComplete="off" disabled={disabled} mono onChange={(event) => set({ address: event.target.value })}
          spellCheck={false} value={value.address} />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
        <FormField label={t('new.repository.token')} required={tokenNeeded}>
          <Input autoComplete="off" disabled={disabled} mono onChange={(event) => set({ token: event.target.value })}
            type="password" value={value.token} />
        </FormField>
        <FormField label={t('new.repository.branch')} required>
          <Input autoComplete="off" disabled={disabled} mono onChange={(event) => set({ branch: event.target.value })}
            spellCheck={false} value={value.branch} />
        </FormField>
      </div>
      <p className="text-xs text-[color:var(--tx3)]">{note ? `${note} ` : ''}{t('new.repository.tokenHelp')}</p>
    </div>
  )
}

/** The repository a review reads, in one line, with the way to change it. */
export const RepositorySummary = ({ branch, host, label, onChange }: {
  branch: string
  host: RepositoryHost
  label: string
  onChange?: () => void
}) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[color:var(--sep)] px-3 py-2.5"
      data-testid="deep-test-repository">
      <Icon className="text-[color:var(--tx3)]" name="code" />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate font-mono text-sm text-[color:var(--tx)]">{label}</span>
        <span className="text-xs text-[color:var(--tx3)]">{words.host(host)} · {branch}</span>
      </div>
      {onChange ? <Button compact onClick={onChange}>{t('repository.change')}</Button> : null}
    </div>
  )
}

/** The fields, and the permission that a repository named for the first time needs. */
export const RepositoryFormFields = ({ disabled = false, form }: { disabled?: boolean; form: RepositoryForm }) => {
  const { t } = useTranslation('deepTest')
  return (
    <div className="grid gap-3">
      <RepositoryFields disabled={disabled} onChange={form.setValue} tokenKept={form.tokenKept}
        tokenNeeded={form.tokenNeeded} value={form.value} />
      {form.another ? (
        <Checkbox checked={form.allowed} disabled={disabled} label={t('repository.allowed')} onChange={form.setAllowed} target="touch" />
      ) : null}
    </div>
  )
}
