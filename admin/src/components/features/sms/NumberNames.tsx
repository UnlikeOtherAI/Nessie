import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'

/** An optional name for each ticked number; left empty, the number is its own name. */
export const NumberNames = ({ numbers, names, onName }: {
  numbers: string[]; names: Record<string, string>; onName: (number: string, name: string) => void
}) => {
  const { t } = useTranslation('sms')
  return <div className="grid min-w-0 gap-4">
    <p className="text-sm text-[color:var(--tx2)]">{t('numberNamesHelp')}</p>
    {numbers.map((number) => <FormField key={number} label={number}>
      <Input value={names[number] ?? ''} placeholder={number} maxLength={80}
        onChange={(event) => onName(number, event.target.value)} />
    </FormField>)}
  </div>
}
