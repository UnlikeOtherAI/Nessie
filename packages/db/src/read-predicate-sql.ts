import { Prisma } from '@prisma/client'

const RELATION_OPERATORS = ['some', 'none', 'every', 'is', 'isNot'] as const
type RelationOperator = typeof RELATION_OPERATORS[number]

/** Compile the canonical entitlement predicate, rather than maintaining a second SQL audience rule.
 * Relations are correlated EXISTS clauses: optional authority branches cannot turn the ordered
 * outer Agent scan into an unordered many-table join. Unsupported predicates fail closed.
 */
export const agentReadSqlWhere = (rootModel: string, rootAlias: string, where: unknown): Prisma.Sql => {
  const models = Prisma.dmmf.datamodel.models
  let serial = 0
  const ident = (name: string) => Prisma.raw(`"${name.replace(/"/g, '""')}"`)
  const combine = (clauses: Prisma.Sql[], operator: 'AND' | 'OR') => clauses.length
    ? Prisma.sql`(${Prisma.join(clauses, ` ${operator} `)})` : Prisma.raw(operator === 'AND' ? 'TRUE' : 'FALSE')
  const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [value]
  const compile = (modelName: string, alias: string, input: unknown): Prisma.Sql => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('INVALID_AGENT_LIST_PREDICATE')
    const model = models.find(item => item.name === modelName)
    if (!model) throw new Error('UNKNOWN_AGENT_LIST_MODEL')
    return combine(Object.entries(input).filter(([, value]) => value !== undefined).map(([key, value]) => {
      if (key === 'AND' || key === 'OR') return combine(list(value).map(item => compile(modelName, alias, item)), key)
      if (key === 'NOT') return combine(list(value).map(item => Prisma.sql`NOT ${compile(modelName, alias, item)}`), 'AND')
      const field = model.fields.find(item => item.name === key)
      if (!field) throw new Error(`UNKNOWN_AGENT_LIST_FIELD:${modelName}.${key}`)
      const column = Prisma.sql`${ident(alias)}.${ident(field.dbName ?? field.name)}`
      if (field.kind === 'object') {
        const related = models.find(item => item.name === field.type)!
        const inverse = related.fields.find(item => item.kind === 'object'
          && item.type === modelName && item.relationName === field.relationName)
        const from = field.relationFromFields?.length ? field : inverse
        if (!from?.relationFromFields?.length) throw new Error('UNSUPPORTED_AGENT_LIST_RELATION')
        const owns = from === field
        const relation = value && typeof value === 'object' ? value as Record<string, unknown> : null
        const named = relation ? RELATION_OPERATORS.filter(name => relation[name] !== undefined) : []
        // Operators only, or the related model's own filter: a mix would drop one of them.
        if (named.length && Object.entries(relation!).some(([name, item]) => item !== undefined
          && !(RELATION_OPERATORS as readonly string[]).includes(name))) {
          throw new Error('UNSUPPORTED_READ_RELATION_FILTER')
        }
        const relationSql = (operator: RelationOperator | undefined, nested: unknown): Prisma.Sql => {
          const target = `r${serial++}`
          const joins = from.relationFromFields!.map((name, index) => {
            const left = (owns ? model : related).fields.find(item => item.name === name)!
            const right = (owns ? related : model).fields.find(item => item.name === from.relationToFields![index])!
            // An owned-agent arm already fixes ownerUserId. Use that same equality
            // in its relation lookup, so the owner's membership is an InitPlan once
            // per request rather than a correlated subplan costed for every agent.
            const fixed = owns ? (input as Record<string, unknown>)[name] : undefined
            const source = typeof fixed === 'string' && left.nativeType?.[0] === 'Uuid'
              ? Prisma.sql`${fixed}::uuid` : Prisma.sql`${ident(owns ? alias : target)}.${ident(left.dbName ?? left.name)}`
            return Prisma.sql`${source}
              = ${ident(owns ? target : alias)}.${ident(right.dbName ?? right.name)}`
          })
          if (nested === null && (operator === 'some' || operator === 'none' || operator === 'every')) {
            throw new Error('UNSUPPORTED_READ_RELATION_FILTER')
          }
          const matches = nested === null ? Prisma.sql`TRUE` : compile(related.name, target, nested)
          // `every` holds when no related row fails the filter, so an empty relation passes.
          const nestedWhere = operator === 'every' ? Prisma.sql`NOT ${matches}` : matches
          const negate = nested === null ? operator !== 'isNot'
            : operator === 'none' || operator === 'isNot' || operator === 'every'
          if (field.isList && !owns && from.relationFromFields!.length === 1) {
            // Read a reachable channel/member set once. A correlated EXISTS inside
            // an audience OR was otherwise costed and probed for every Agent row.
            const foreign = related.fields.find(item => item.name === from.relationFromFields![0])!
            const source = model.fields.find(item => item.name === from.relationToFields![0])!
            const sourceColumn = Prisma.sql`${ident(alias)}.${ident(source.dbName ?? source.name)}`
            const targetColumn = Prisma.sql`${ident(target)}.${ident(foreign.dbName ?? foreign.name)}`
            const included = Prisma.sql`${sourceColumn} IN (SELECT ${targetColumn}
              FROM ${ident(related.dbName ?? related.name)} ${ident(target)}
              WHERE ${targetColumn} IS NOT NULL AND ${nestedWhere})`
            if (negate) return source.isRequired ? Prisma.sql`NOT (${included})`
              : Prisma.sql`(${sourceColumn} IS NULL OR NOT (${included}))`
            return included
          }
          const exists = Prisma.sql`EXISTS (SELECT 1 FROM ${ident(related.dbName ?? related.name)} ${ident(target)}
            WHERE ${combine(joins, 'AND')} AND ${nestedWhere})`
          return negate ? Prisma.sql`NOT ${exists}` : exists
        }
        // Every operator a filter names applies: `{ some, every }` is both, never the first alone.
        return named.length ? combine(named.map(operator => relationSql(operator, relation![operator])), 'AND')
          : relationSql(undefined, value)
      }
      if (field.type === 'Json' && value && typeof value === 'object' && 'path' in value) {
        const json = value as { path: unknown; equals?: unknown; not?: unknown }
        if (!Array.isArray(json.path) || !json.path.every(item => typeof item === 'string')
          || Object.keys(json).some(key => !['path', 'equals', 'not'].includes(key))) {
          throw new Error('UNSUPPORTED_READ_JSON_PREDICATE')
        }
        const source = Prisma.sql`(${column} #> ${json.path}::text[])`
        const equal = (item: unknown) => item === Prisma.AnyNull
          ? Prisma.sql`(${source} IS NULL OR ${source} = 'null'::jsonb)`
          : item === Prisma.DbNull ? Prisma.sql`${source} IS NULL`
          : item === Prisma.JsonNull ? Prisma.sql`${source} = 'null'::jsonb`
          : Prisma.sql`${source} = ${JSON.stringify(item)}::jsonb`
        return combine([
          ...('equals' in json ? [equal(json.equals)] : []),
          ...('not' in json ? [Prisma.sql`NOT (${equal(json.not)})`] : []),
        ], 'AND')
      }
      const cast = field.kind === 'enum' ? ident(field.type)
        : Prisma.raw(field.nativeType?.[0] === 'Uuid' ? 'uuid'
          : field.type === 'Boolean' ? 'boolean' : field.type === 'DateTime' ? 'timestamptz' : 'text')
      const parameter = (item: unknown) => Prisma.sql`CAST(${item} AS ${cast})`
      const scalar = (item: unknown): Prisma.Sql => item === null ? Prisma.sql`${column} IS NULL`
        : Prisma.sql`${column} = ${parameter(item)}`
      if (!value || typeof value !== 'object' || value instanceof Date) return scalar(value)
      const filter = value as Record<string, unknown>
      return combine(Object.entries(filter).filter(([op]) => op !== 'mode').map(([op, item]) => {
        if (op === 'equals') return scalar(item)
        if (op === 'not') return item === null ? Prisma.sql`${column} IS NOT NULL` : Prisma.sql`NOT (${scalar(item)})`
        if (op === 'in' || op === 'notIn') {
          if (!Array.isArray(item)) throw new Error('INVALID_AGENT_LIST_SET')
          const included = item.length ? Prisma.sql`${column} IN (${Prisma.join(item.map(parameter))})` : Prisma.sql`FALSE`
          return op === 'notIn' ? Prisma.sql`NOT (${included})` : included
        }
        if (op === 'contains') return filter.mode === 'insensitive'
          ? Prisma.sql`${column} ILIKE ${`%${String(item)}%`}` : Prisma.sql`${column} LIKE ${`%${String(item)}%`}`
        const comparisons: Record<string, string> = { gt: '>', gte: '>=', lt: '<', lte: '<=' }
        const comparison = comparisons[op]
        if (comparison) return Prisma.sql`${column} ${Prisma.raw(comparison)} ${parameter(item)}`
        throw new Error(`UNSUPPORTED_AGENT_LIST_OPERATOR:${op}`)
      }), 'AND')
    }), 'AND')
  }
  return compile(rootModel, rootAlias, where)
}
