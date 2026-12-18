import type { AccessPerson, AccessPersonState } from '../deep-test-model'
import { accessPeople, projects as exampleProjects, VIEWER } from '../example/example-data'
import type { DeepTestPreviewState } from './preview-store'

const READER_STATE: Record<DeepTestPreviewState['identity']['state'], AccessPersonState> = {
  checking: 'checking', none: 'invited', refused: 'refused', verified: 'verified',
}

/**
 * Who is in the security projects this tab holds. An example colleague stays
 * in the example projects they were added to, while those are there. The
 * reader is listed under their own name and their own identity check: in every
 * project once verified, the ones they made included, and before that only in
 * the project somebody added them to. A person left with no project is not
 * listed.
 */
export const previewPeople = (
  { identity, projects }: Pick<DeepTestPreviewState, 'identity' | 'projects'>, viewerName: string,
): AccessPerson[] => {
  const held = new Set(projects.map((project) => project.id))
  const exampleNames = exampleProjects.filter((project) => held.has(project.id)).map((project) => project.name)
  return accessPeople.flatMap((person): AccessPerson[] => {
    if (person.id !== VIEWER.id) {
      const theirs = person.projects.filter((name) => exampleNames.includes(name))
      return theirs.length > 0 ? [{ ...person, projects: theirs }] : []
    }
    const theirs = (identity.state === 'verified' ? projects : projects.slice(0, 1)).map((project) => project.name)
    if (theirs.length === 0) return []
    const reader = { id: person.id, name: viewerName, projects: theirs, state: READER_STATE[identity.state] }
    return [identity.state === 'verified' ? { ...reader, verifiedAt: identity.at } : reader]
  })
}
