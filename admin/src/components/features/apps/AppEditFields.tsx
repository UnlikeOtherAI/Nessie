import type { AppCurationFields } from '@nessie/schemas'
import { APP_CATEGORIES } from '@nessie/schemas'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { appCategoryText } from './app-i18n'
import { appText } from '../../../i18n/apps'

type Props = { fields: AppCurationFields; errors: Record<string, string>; disabled: boolean;
  setField: <K extends keyof AppCurationFields>(key: K, value: AppCurationFields[K]) => void }

/** Less common catalogue details stay behind one disclosure, in the app's own editor. */
export const AppEditFields = ({ fields, setField, errors, disabled }: Props) => (
  <details className="grid gap-4">
    <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-[color:var(--tx)]">
      {appText('curation.moreDetails')}
    </summary>
    <div className="grid gap-4 pt-2">
      <FormField label={appText('curation.category')} error={errors.primaryCategory}>
        <Select disabled={disabled} value={fields.primaryCategory}
          onChange={(event) => setField('primaryCategory', event.target.value as AppCurationFields['primaryCategory'])}>
          {APP_CATEGORIES.map((category) => (
            <option key={category} value={category}>{appCategoryText(category)}</option>
          ))}
        </Select>
      </FormField>
      {(['tags', 'aliases'] as const).map((key) => (
        <FormField key={key} label={appText(`curation.${key}`)} help={appText('curation.commaSeparated')} error={errors[key]}>
          <Input disabled={disabled} value={fields[key].join(', ')}
            onChange={(event) => setField(key, event.target.value ? event.target.value.split(',').map((value) => value.trim()) : [])}
            onBlur={() => setField(key, fields[key].filter(Boolean))} />
        </FormField>
      ))}
      <FormField label={appText('curation.vendor')} error={errors.vendor}>
        <Input disabled={disabled} value={fields.vendor ?? ''}
          onChange={(event) => setField('vendor', event.target.value || null)} />
      </FormField>
      {(['websiteUrl', 'documentationUrl', 'repositoryUrl'] as const).map((key) => (
        <FormField key={key} label={appText(`curation.${key}`)} error={errors[key]}>
          <Input disabled={disabled} type="url" value={fields[key] ?? ''}
            onChange={(event) => setField(key, event.target.value || null)} />
        </FormField>
      ))}
      <FormField label={appText('curation.agentSummary')} error={errors.description}>
        <Textarea disabled={disabled} rows={3} value={fields.description}
          onChange={(event) => setField('description', event.target.value)} />
      </FormField>
    </div>
  </details>
)
