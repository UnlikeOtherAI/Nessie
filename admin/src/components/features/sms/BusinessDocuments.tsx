import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTable } from '../../shared/DataTable'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsBusiness } from '../../../facades/sms/contracts'
import { SmsError, SmsStatus } from './SmsPage'

export const BusinessDocuments = ({ business }: { business: SmsBusiness }) => {
  const { t } = useTranslation('sms')
  const [kind, setKind] = useState('registration')
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const upload = useSmsAction()
  return <Section title={t('documents')} description={t('documentPrivacy')}>
    <DataTable label={t('documents')} layout="fixed" expandable={false} rows={business.documents} rowKey={(row) => row.id}
      empty={t('noDocuments')} columns={[
        { key: 'name', header: t('document'), render: (row) => <div><span>{row.name}</span>
          <p className="text-xs text-[color:var(--tx2)]">{t(`documentKinds.${row.kind}`)}</p></div> },
        { key: 'status', header: t('statusLabel'), render: (row) => <div><SmsStatus status={row.status} />
          {row.reason && <p className="mt-1 text-xs">{row.reason}</p>}</div> },
      ]} />
    <form className="grid gap-4" onSubmit={(event) => {
      event.preventDefault()
      if (!file) return
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) || file.size > 10 * 1024 * 1024) {
        setError(t('invalidDocument'))
        return
      }
      setError(null)
      upload.mutate({ path: 'businesses/' + business.id + '/documents', body: {
        revision: business.revision, name: file.name, kind, size: file.size, type: file.type,
      } }, { onSuccess: () => setFile(null) })
    }}>
      <FormField label={t('documentType')}><Select value={kind} onChange={(event) => setKind(event.target.value)}>
        {['registration', 'address', 'identity', 'authority'].map((value) =>
          <option key={value} value={value}>{t(`documentKinds.${value}`)}</option>)}
      </Select></FormField>
      <FormField label={t('chooseDocument')} help={t('mockUpload')}>
        <Input key={file?.name ?? 'empty'} type="file" accept=".pdf,.jpg,.jpeg,.png"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
      </FormField>
      <div><button className="admin-button admin-button-secondary" disabled={!file || upload.isPending} type="submit">
        {t('uploadDocument')}
      </button></div>
      {error && <p role="alert">{error}</p>}<SmsError error={upload.error ? formErrorMessage(upload.error, upload.error.message) : undefined} />
    </form>
  </Section>
}
