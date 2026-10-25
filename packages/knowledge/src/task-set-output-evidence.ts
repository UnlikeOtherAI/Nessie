import { createHash } from 'node:crypto'
import { TaskSetDisclosureSchema, type TaskSetDisclosure } from '@nessie/schemas'
import { taskSetCanonicalJson } from './task-set-records.js'
import type { TaskSetArtifactRow, TaskSetArtifactFormat } from './task-set-output-render.js'

export const taskSetArtifactEvidence = (output: TaskSetArtifactFormat, baseDisclosure: TaskSetDisclosure) => {
  const digest = createHash('sha256').update(taskSetCanonicalJson(output))
  const scopes = new Map<string, TaskSetDisclosure['basisScopes'][number]>()
  const authors = new Map<string, TaskSetDisclosure['disclosureSources'][number]>()
  const add = (value: unknown) => {
    const disclosure = TaskSetDisclosureSchema.parse(value)
    for (const scope of disclosure.basisScopes) scopes.set(taskSetCanonicalJson(scope), scope)
    for (const author of disclosure.disclosureSources) authors.set(taskSetCanonicalJson(author), author)
    return disclosure
  }
  const base = add(baseDisclosure)
  digest.update(taskSetCanonicalJson(base))
  return {
    add,
    row: (row: TaskSetArtifactRow) => {
      const basis = add(row.disclosure)
      digest.update(taskSetCanonicalJson({ ...row, disclosure: basis })).update('\n')
    },
    source: (row: unknown) => { digest.update(taskSetCanonicalJson(row)).update('\n') },
    result: () => ({ contentHash: digest.digest('hex'),
      disclosure: { classified: true as const, basisScopes: [...scopes.values()], disclosureSources: [...authors.values()] } }),
  }
}
