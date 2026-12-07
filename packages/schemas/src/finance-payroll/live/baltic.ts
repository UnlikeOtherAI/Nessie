import { BalticPayrollInput, euBalticPayrollInputSchemas } from '../eu-baltic/input.js'
import { field } from './fields.js'

export function balticFields(country: keyof typeof euBalticPayrollInputSchemas) {
  const object = BalticPayrollInput.options.find(o => o.shape.country.value === country)!
  const shape: Record<string,{ safeParse(value:unknown): { success:boolean } }> = object.shape
  type JsonField = { type?: string; description?: string; const?: string; enum?: string[]; anyOf?: { const: number }[] }
  const properties = euBalticPayrollInputSchemas[country].properties as Record<string,JsonField>
  return Object.entries(properties).filter(([key]) => !['country','gross','payDate','currency'].includes(key)).map(([key, f]) => {
    const options = f.const !== undefined ? [f.const] : f.enum ?? f.anyOf?.map(x => x.const)
    return field(key, options ? options.length === 1 ? 'confirmation' : 'choice'
      : f.type === 'boolean' ? 'boolean' : f.type === 'integer' ? 'number' : key === 'accidentPercent' ? 'percentage' : 'money',
    f.description, value => !!shape[key]?.safeParse(value).success, options)
  })
}
