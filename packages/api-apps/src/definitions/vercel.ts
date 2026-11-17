import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppPropertyInput } from '../property.js'

/**
 * Vercel REST API (https://vercel.com/docs/rest-api), with an access token
 * from the account's settings sent as a bearer token. A token can reach a
 * team's projects only when `teamId` names that team.
 */

const team: ApiAppPropertyInput = {
  type: 'string', in: 'query', param: 'teamId', required: false, minLength: 1, maxLength: 64,
  pattern: '^[A-Za-z0-9_-]{1,64}$',
  description: 'Id of the team that owns the project, from teams_list. Leave it out for a personal account.',
}
const idOrName = (description: string): ApiAppPropertyInput => ({
  type: 'string', in: 'path', required: true, minLength: 1, maxLength: 253, pattern: '^[A-Za-z0-9._-]{1,253}$',
  description,
})
const limit = (maximum: number): ApiAppPropertyInput => ({
  type: 'integer', in: 'query', required: false, minimum: 1, maximum, description: `How many to return, 1 to ${maximum}.`,
})
const millis = (description: string): ApiAppPropertyInput => ({
  type: 'integer', in: 'query', required: false, minimum: 0, maximum: 9_999_999_999_999, description,
})

export const vercel = {
  slug: 'vercel',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000012',
  name: 'Vercel',
  vendor: 'Vercel',
  website: 'https://vercel.com',
  documentation: 'https://vercel.com/docs/rest-api',
  categories: ['infrastructure', 'development'],
  listing: {
    shortDescription: 'Let your agents read Vercel projects, deployments and build logs, and redeploy.',
    longDescription: 'Connect Vercel with an access token. Your agents can list your teams and projects, list and '
      + 'read deployments and read a deployment\'s build log. They can redeploy an existing deployment, to preview or '
      + 'to production, and each redeployment starts only after you approve it.',
    tags: ['hosting', 'deployments', 'frontend', 'serverless', 'devops'],
    aliases: ['vercel', 'zeit', 'vercel deployments'],
  },
  auth: { method: 'bearer' },
  baseUrl: 'https://api.vercel.com',
  operations: [
    {
      name: 'user_get', title: 'Read the signed-in user', effect: 'read', method: 'GET', path: '/v2/user',
      description: 'Read the Vercel user whose token this connection uses: their id, user name, name and email.',
      input: {},
    },
    {
      name: 'teams_list', title: 'List teams', effect: 'read', method: 'GET', path: '/v2/teams',
      description: 'List the teams the user belongs to, with each team\'s id, slug and name.',
      input: { limit: limit(100) },
    },
    {
      name: 'projects_list', title: 'List projects', effect: 'read', method: 'GET', path: '/v10/projects',
      description: 'List projects with each one\'s id, name, framework, linked repository and latest deployments.',
      input: {
        team_id: team,
        search: { type: 'string', in: 'query', required: false, minLength: 1, maxLength: 100,
          description: 'Only projects whose name contains this text.' },
        limit: limit(100),
      },
    },
    {
      name: 'project_get', title: 'Read a project', effect: 'read', method: 'GET', path: '/v9/projects/{project}',
      description: 'Read one project with its settings, domains, linked repository and latest deployments.',
      input: { project: idOrName('The project\'s id or name, from projects_list.'), team_id: team },
    },
    {
      name: 'deployments_list', title: 'List deployments', effect: 'read', method: 'GET', path: '/v7/deployments',
      description: 'List deployments, newest first, with each one\'s id, address, state (such as READY or ERROR), '
        + 'target, branch, commit and creation time.',
      input: {
        team_id: team,
        project_id: { type: 'string', in: 'query', param: 'projectId', required: false, minLength: 1, maxLength: 253,
          pattern: '^[A-Za-z0-9._-]{1,253}$', description: 'Only deployments of this project id or name.' },
        target: { type: 'string', in: 'query', required: false, maxLength: 10, enum: ['production', 'preview'],
          description: 'Only production or only preview deployments.' },
        state: { type: 'string', in: 'query', required: false, maxLength: 60,
          pattern: '^(BUILDING|ERROR|INITIALIZING|QUEUED|READY|CANCELED)(,(BUILDING|ERROR|INITIALIZING|QUEUED|READY|CANCELED))*$',
          description: 'Only these states, comma-separated: BUILDING, ERROR, INITIALIZING, QUEUED, READY, CANCELED.' },
        branch: { type: 'string', in: 'query', required: false, minLength: 1, maxLength: 255,
          description: 'Only deployments of this Git branch.' },
        since: millis('Only deployments created after this time, in milliseconds since 1970.'),
        until: millis('Only deployments created before this time, in milliseconds since 1970.'),
        limit: limit(100),
      },
    },
    {
      name: 'deployment_get', title: 'Read a deployment', effect: 'read', method: 'GET',
      path: '/v13/deployments/{deployment}',
      description: 'Read one deployment with its state, address, target, Git source, creator and any error.',
      input: { deployment: idOrName('The deployment\'s id (dpl_…) or its address without https://.'), team_id: team },
    },
    {
      name: 'deployment_events_list', title: 'Read a deployment\'s build log', effect: 'read', method: 'GET',
      path: '/v3/deployments/{deployment}/events',
      description: 'Read the build log lines of a deployment, oldest first, with each line\'s time and text. Use it to '
        + 'see why a build failed.',
      input: {
        deployment: idOrName('The deployment\'s id (dpl_…) or its address without https://.'),
        team_id: team,
        direction: { type: 'string', in: 'query', required: false, maxLength: 8, enum: ['forward', 'backward'],
          description: 'forward (oldest first, the default) or backward (newest first).' },
        limit: limit(1000),
      },
      // Never follow the live stream: the call returns the lines written so far.
      fixed: { query: { follow: 0 } },
    },
    {
      name: 'deployment_redeploy', title: 'Redeploy', effect: 'write', method: 'POST', path: '/v13/deployments',
      description: 'Start a new build of an existing deployment with its project settings, as a preview or to '
        + 'production. The person is asked to approve each redeployment first. Returns the new deployment.',
      input: {
        team_id: team,
        name: { type: 'string', in: 'body', required: true, minLength: 1, maxLength: 100,
          pattern: '^[A-Za-z0-9._-]{1,100}$', description: 'The project\'s name.' },
        deployment_id: { type: 'string', in: 'body', path: 'deploymentId', required: true, minLength: 1, maxLength: 64,
          pattern: '^dpl_[A-Za-z0-9]{1,60}$', description: 'Id of the deployment to build again, such as dpl_2qn7PZ….' },
        target: { type: 'string', in: 'body', required: false, maxLength: 10, enum: ['production', 'staging'],
          description: 'production or staging. Leave it out for a preview deployment.' },
      },
    },
  ],
  check: { operation: 'user_get', arguments: {} },
} satisfies ApiAppDefinitionInput
