/** Dev › DeepTest: the welcome page, then the security projects once the reader may use it. */
export const DEEP_TEST_PATH = '/dev/deeptest'
export const DEEP_TEST_AGREEMENT_PATH = `${DEEP_TEST_PATH}/agreement`
export const DEEP_TEST_EXAMPLE_PATH = `${DEEP_TEST_PATH}/example`

export const deepTestExampleFindingPath = (findingId: string): string =>
  `${DEEP_TEST_EXAMPLE_PATH}/findings/${encodeURIComponent(findingId)}`

/** A security project: its reviews and findings, behind the identity check. */
export const securityProjectPath = (projectId: string): string =>
  `/projects/security/${encodeURIComponent(projectId)}`

export const securityFindingPath = (projectId: string, findingId: string): string =>
  `${securityProjectPath(projectId)}/findings/${encodeURIComponent(findingId)}`

/** Any other project's Architecture section: its reviews and findings. */
export const projectArchitecturePath = (projectId: string): string =>
  `/projects/${encodeURIComponent(projectId)}/architecture`

export const architectureFindingPath = (projectId: string, findingId: string): string =>
  `${projectArchitecturePath(projectId)}/findings/${encodeURIComponent(findingId)}`
