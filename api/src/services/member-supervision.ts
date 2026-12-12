// Who stands where for a supervision change, a supervisors' read or a change to
// a member's agent rules lives in `@nessie/team-admin`, so the Personal
// Assistant's guidance tool (worker) asks exactly what the routes ask.
export {
  resolveSupervisionStanding,
  type SupervisionStanding,
  type SupervisionStandingDeps,
} from '@nessie/team-admin'
