import { Prisma } from '@prisma/client'

/** Decode only table columns from to_jsonb(row); JSON-valued product data stays untouched. */
export const decodePrismaJsonRow = <Row>(modelName: string, input: unknown): Row | null => {
  if (input === null || input === undefined) return null
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('INVALID_PRISMA_JSON_ROW')
  const model = Prisma.dmmf.datamodel.models.find(item => item.name === modelName)
  if (!model) throw new Error('UNKNOWN_PRISMA_JSON_MODEL')
  const raw = input as Record<string, unknown>
  return Object.fromEntries(model.fields.filter(field => field.kind !== 'object').map(field => {
    const value = raw[field.dbName ?? field.name]
    if (value === undefined) throw new Error(`MISSING_PRISMA_JSON_COLUMN:${modelName}.${field.name}`)
    if (field.type === 'BigInt' && typeof value === 'number' && !Number.isSafeInteger(value)) {
      throw new Error(`LOSSY_PRISMA_JSON_BIGINT:${modelName}.${field.name}`)
    }
    return [field.name, value === null ? null : field.type === 'DateTime' ? new Date(String(value))
      : field.type === 'BigInt' ? BigInt(String(value))
      : field.type === 'Decimal' ? new Prisma.Decimal(String(value)) : value]
  })) as Row
}
