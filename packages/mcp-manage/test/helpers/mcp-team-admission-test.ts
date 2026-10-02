import test, { type TestContext } from 'node:test'

import { liveTeamAdmissionFixture } from '../../../runtime/test/helpers/live-team-admission-fixture.js'

export const MCP_TEST_TEAM = '00000000-0000-4000-8000-0000000000a2'

type AdmissionOptions = {
  organizationId: string
  teamId: string
  principalId: string
  organizationRole?: string
  teamRole?: string
}

type LiveAdmission = Awaited<ReturnType<typeof liveTeamAdmissionFixture>>
type TestBody = (context: TestContext, admission: LiveAdmission) => void | Promise<void>
type AdmissionCallback<T> = () => T | Promise<T>

/** Register one explicit original selected-Team admission around a controlled unit proof. */
export const createMcpTeamAdmissionTest = (options: AdmissionOptions) =>
  (name: string, body: TestBody): void => {
    test(name, async (context) => {
      const admission = await liveTeamAdmissionFixture(false, options)
      await admission.run(async () => await body(context, admission))
    })
  }

export const runWithMcpTeamAdmission = async <T>(
  options: AdmissionOptions,
  body: AdmissionCallback<T>,
): Promise<T> => {
  const admission = await liveTeamAdmissionFixture(false, options)
  return await admission.run(body)
}
