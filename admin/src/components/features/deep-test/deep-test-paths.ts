/** Dev › DeepTest: the welcome page, then the security projects once the reader may use it. */
export const DEEP_TEST_PATH = '/dev/deeptest'
export const DEEP_TEST_AGREEMENT_PATH = `${DEEP_TEST_PATH}/agreement`
export const DEEP_TEST_EXAMPLE_PATH = `${DEEP_TEST_PATH}/example`

export const deepTestExampleFindingPath = (findingId: string): string =>
  `${DEEP_TEST_EXAMPLE_PATH}/findings/${encodeURIComponent(findingId)}`

/**
 * A security project. While the screens run on example data it has an address
 * of its own under Projects; once the API marks a project as a security
 * project it is a project like any other, with a Security section.
 */
export const securityProjectPath = (projectId: string): string =>
  `/projects/security/${encodeURIComponent(projectId)}`

export const securityFindingPath = (projectId: string, findingId: string): string =>
  `${securityProjectPath(projectId)}/findings/${encodeURIComponent(findingId)}`
