import type { AccessPerson, AccessPersonState } from '../../../../lib/deep-test-model'
import { accessPeople, projects as exampleProjects, VIEWER } from '../example/example-data'
import type { DeepTestPreviewState } from './preview-store'

const READER_STATE: Record<DeepTestPreviewState['identity']['state'], AccessPersonState> = {
  checking: 'checking', none: 'invited', refused: 'refused', verified: 'verified',
}

/**
 * Who is in the security projects this tab holds, including the colleagues
 * selected when a project was created. The reader appears in their own name.
 */
export const previewPeople = (
  { identity, invitedUserIdsByProject, projects }: Pick<DeepTestPreviewState,
    'identity' | 'invitedUserIdsByProject' | 'projects'>, viewerName: string,
): AccessPerson[] => {
  const exampleNames = new Map(exampleProjects.map((project) => [project.id, project.name]))
  return accessPeople.flatMap((person): AccessPerson[] => {
    if (person.id !== VIEWER.id) {
      const theirs = projects.filter(({ id }) => {
        const exampleName = exampleNames.get(id)
        return invitedUserIdsByProject?.[id]?.includes(person.id)
          || (exampleName !== undefined && person.projects.includes(exampleName))
      }).map((project) => project.name)
      return theirs.length > 0 ? [{ ...person, projects: theirs }] : []
    }
    const theirs = (identity.state === 'verified' ? projects : projects.slice(0, 1)).map((project) => project.name)
    if (theirs.length === 0) return []
    const reader = { id: person.id, name: viewerName, projects: theirs, state: READER_STATE[identity.state] }
    return [identity.state === 'verified' ? { ...reader, verifiedAt: identity.at } : reader]
  })
}
