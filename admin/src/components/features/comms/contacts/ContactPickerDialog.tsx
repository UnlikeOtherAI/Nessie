import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useContactSearch } from '../../../../facades/comms-contacts/hooks'
import { Dialog } from '../../../shared/Dialog'
import { Input } from '../../../shared/FormControls'
import { QueryState } from '../../../shared/QueryState'
import { Row, RowList } from '../../../shared/RowList'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import { channelKey } from './contact-presentation'
import { ProviderMarks } from './ProviderMarks'

const SEARCH_DELAY_MS = 250

/**
 * Merge into… (surfaces.md §5): the other contacts of this contact's team,
 * searched by the same local strings as the list. Choosing one opens the
 * review for the pair; a contact in another team is never offered.
 */
export const ContactPickerDialog = ({ contact, onClose, onPick, open }: {
  contact: { id: string; teamId: string } | null
  onClose: () => void
  onPick: (otherId: string) => void
  open: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const search = useContactSearch(open ? contact?.teamId ?? '' : '', query)
  const found = (search.data?.contacts ?? []).filter((row) => row.id !== contact?.id)

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(draft.trim()), SEARCH_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [draft])

  const close = () => {
    setDraft('')
    setQuery('')
    onClose()
  }

  return (
    <Dialog description={t('merge.pick.description')} onClose={close} open={open} size="lg" title={t('merge.pick.title')}>
      <div className="grid gap-3 pt-3">
        <label className="grid gap-1 text-sm text-[color:var(--tx2)]">
          <span>{t('merge.pick.search')}</span>
          <Input
            autoComplete="off"
            onChange={(event) => setDraft(event.target.value)}
            placeholder={t('merge.pick.placeholder')}
            type="search"
            value={draft}
          />
        </label>
        {!query ? <p className="text-sm text-[color:var(--tx3)]">{t('merge.pick.hint')}</p> : (
          <QueryState
            className="py-4"
            emptyLabel={t('merge.pick.empty')}
            errorLabel={t('merge.pick.failed')}
            isEmpty={found.length === 0}
            loadingLabel={t('merge.pick.loading')}
            query={search}
          >
            {() => (
              <RowList label={t('merge.pick.results')}>
                {found.map((row) => (
                  <Row
                    key={row.id}
                    leading={(
                      <CustomerIdentityTile name={row.label} pictureUrl={row.pictureUrl} seed={row.seed} size={30} />
                    )}
                    onClick={() => {
                      setDraft('')
                      setQuery('')
                      onPick(row.id)
                    }}
                    subtitle={row.channels[0] ? channelKey(row.channels[0]) : undefined}
                    title={row.label}
                    trailing={<ProviderMarks channels={row.channels} />}
                  />
                ))}
              </RowList>
            )}
          </QueryState>
        )}
      </div>
    </Dialog>
  )
}
