import { useState } from 'react'

import type { RepositoryHost, RepositoryInput, ReviewProject } from '../../../lib/deep-test-model'

export type RepositoryValue = { address: string; branch: string; host: RepositoryHost; token: string }

export const emptyRepository = (host: RepositoryHost = 'github'): RepositoryValue =>
  ({ address: '', branch: 'main', host, token: '' })

/**
 * An address a repository can be fetched from, or the `owner/name` GitHub and GitLab use for one. A token
 * inside an address would be shown wherever the address is, so it belongs in its own field.
 */
const isAddress = ({ address, host }: RepositoryValue): boolean => {
  const given = address.trim()
  if (/^https?:\/\/[^/]*@/i.test(given)) return false
  return /^(https?:\/\/|ssh:\/\/|git@)\S+/i.test(given) || (host !== 'git' && /^[\w.-]+(\/[\w.-]+)+$/.test(given))
}

export const repositoryReady = (value: RepositoryValue, tokenNeeded: boolean): boolean =>
  isAddress(value) && value.branch.trim().length > 0 && (!tokenNeeded || value.token.trim().length > 0)

export const toRepositoryInput = (value: RepositoryValue): RepositoryInput => ({
  branch: value.branch.trim(), host: value.host, repository: value.address.trim(),
  ...(value.token.trim() ? { token: value.token.trim() } : {}),
})

/**
 * Choosing or changing the repository a project has reviewed. The token given for one repository is never
 * used for another, so changing the address asks for it again; and whoever names a repository says that it
 * may be reviewed.
 */
export const useRepositoryForm = (project: Pick<ReviewProject, 'repository' | 'security'>) => {
  const current = project.repository
  const [value, setValue] = useState<RepositoryValue>(() => current
    ? { address: current.label, branch: current.branch, host: current.host, token: '' } : emptyRepository())
  const [allowed, setAllowed] = useState(false)
  const another = !current || current.label !== value.address.trim() || current.host !== value.host
  const tokenKept = Boolean(current?.hasToken) && !another
  // A security project's code is never public; an ordinary project's may be.
  const tokenNeeded = project.security && !tokenKept
  return {
    allowed,
    /** It is not the repository that was reviewed so far, so permission is asked for. */
    another,
    input: toRepositoryInput(value),
    ready: repositoryReady(value, tokenNeeded) && (!another || allowed),
    setAllowed,
    setValue: (next: RepositoryValue) => {
      if (next.address !== value.address || next.host !== value.host) setAllowed(false)
      setValue(next)
    },
    tokenKept,
    tokenNeeded,
    value,
  }
}

export type RepositoryForm = ReturnType<typeof useRepositoryForm>
