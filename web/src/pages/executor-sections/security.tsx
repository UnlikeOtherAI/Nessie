// What contains an executor: the workspace root, drafts, the guest, credentials and grants.
import { useCopy } from '../../i18n/catalog'
import { Code, Para } from './parts'

export const ExecutorSecurity = () => {
  const { security } = useCopy('executors')
  const { credentials, grants, guest, root, writes } = security
  return (
    <>
      <h2 id="security">{security.heading}</h2>

      <h3 id="workspace-root">{root.heading}</h3>
      <Para text={root.selection} />
      <p>{root.paths}</p>

      <h3 id="drafts-and-promotion">{writes.heading}</h3>
      <Para text={writes.draft} />
      <Para text={writes.promote} />
      <p>{writes.apply}</p>

      <h3 id="guest-isolation">{guest.heading}</h3>
      <p>{guest.isolation}</p>
      <p>{guest.noNetwork}</p>
      <p>{guest.origins}</p>

      <h3 id="credentials">{credentials.heading}</h3>
      <Para text={credentials.store} />
      <p>{credentials.browser}</p>
      <p>{credentials.persisted}</p>

      <h3 id="grants-and-lifecycle">{grants.heading}</h3>
      <Para text={grants.exact} />
      <Para text={grants.immediate} />
      <p>{grants.password}</p>
      <p>{grants.states}</p>
      <Code>{`pending_pairing → online ↔ offline
        │             ↓
        └──────────→ draining → revoked
                         ↓
                       error`}</Code>
      <Para text={grants.lifecycle} />
    </>
  )
}
