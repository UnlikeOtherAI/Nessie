import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceBooksSetup } from '@nessie/schemas'
import { Disclosure } from '../../shared/Disclosure'
import { KeyValueList } from '../../shared/KeyValueList'

/** One private source review for the page and its required second confirmation. */
export const useBooksSource = ({ setup, teamName, connectionLabel, disambiguate = false }: {
  setup: FinanceBooksSetup; teamName: string; connectionLabel: string; disambiguate?: boolean
}) => {
  const { t } = useTranslation('apps')
  const [identifiersOpen, setIdentifiersOpen] = useState(disambiguate)
  const fields = [
    { label: t('books.team'), value: teamName, id: setup.teamId },
    { label: t('books.xeroBooks'), value: setup.books.name, id: setup.books.id },
    { label: t('books.connection'), value: setup.connection.label === connectionLabel
      ? connectionLabel : setup.connection.label + ' · ' + connectionLabel, id: setup.connection.id },
  ]
  return { identifiersOpen, setIdentifiersOpen, fields }
}

export const AppFinanceBooksSource = (props: Parameters<typeof useBooksSource>[0]) => {
  const { t } = useTranslation('apps')
  const { identifiersOpen, setIdentifiersOpen, fields } = useBooksSource(props)
  return <div className="grid min-w-0 gap-3" data-nessie-private>
    <KeyValueList className="break-words" items={fields} layout="grid" />
    <Disclosure label={t('books.identifiers')} onOpenChange={setIdentifiersOpen} open={identifiersOpen}>
      <KeyValueList items={fields.map(field => ({ label: field.label, value: field.id, mono: true }))} layout="grid" />
    </Disclosure>
  </div>
}
