import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppPropertyInput } from '../property.js'

/**
 * WordPress.com, through its REST API v1.1
 * (https://developer.wordpress.com/docs/api/). A person signs in with
 * WordPress.com OAuth 2 (https://developer.wordpress.com/docs/api/oauth2/),
 * which also covers Jetpack-connected sites; a self-hosted site without
 * Jetpack is not reachable this way. A new post is always created as a draft;
 * publishing is a separate operation the person approves.
 */

const site: ApiAppPropertyInput = {
  type: 'string', in: 'path', required: true, minLength: 1, maxLength: 253,
  pattern: '^([0-9]{1,20}|[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?)$',
  description: 'The site: its numeric id or its address without https://, such as example.wordpress.com, from sites_list.',
}
const postId: ApiAppPropertyInput = {
  type: 'integer', in: 'path', required: true, minimum: 1, maximum: 9_007_199_254_740_991,
  description: 'Id of the post or page.',
}
const html = (description: string, required: boolean, maxLength: number): ApiAppPropertyInput => ({
  type: 'string', in: 'body', required, minLength: required ? 1 : 0, maxLength, description,
})
const termList = (description: string): ApiAppPropertyInput => ({
  type: 'string', in: 'body', required: false, maxLength: 2000, description,
})

export const wordpress = {
  slug: 'wordpress',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-00000000000c',
  name: 'WordPress.com',
  vendor: 'Automattic',
  website: 'https://wordpress.com',
  documentation: 'https://developer.wordpress.com/docs/api/',
  categories: ['marketing', 'files_documents'],
  listing: {
    shortDescription: 'Let your agents read your WordPress.com posts and pages, write drafts and publish them.',
    longDescription: 'Sign in with WordPress.com. Your agents can list your sites, and list and read their posts and '
      + 'pages. They can write a new post or page as a draft, which nobody sees until it is published, and publish a '
      + 'draft after you approve it. Sites connected to WordPress.com through Jetpack work the same way.',
    tags: ['blog', 'website', 'posts', 'content', 'cms'],
    aliases: ['wordpress', 'wordpress.com', 'wp', 'jetpack', 'blog'],
  },
  auth: {
    method: 'oauth2',
    authorizationUrl: 'https://public-api.wordpress.com/oauth2/authorize',
    tokenUrl: 'https://public-api.wordpress.com/oauth2/token',
    scopes: ['posts', 'sites', 'users'],
    clientSource: 'operator_or_instance',
  },
  baseUrl: 'https://public-api.wordpress.com/rest/v1.1',
  operations: [
    {
      name: 'me_get', title: 'Read the signed-in account', effect: 'read', method: 'GET', path: '/me',
      description: 'Read the WordPress.com account this connection signed in as: its id, user name, display name and '
        + 'primary site.',
      input: {},
    },
    {
      name: 'sites_list', title: 'List sites', effect: 'read', method: 'GET', path: '/me/sites',
      description: 'List the WordPress.com and Jetpack sites this connection can reach, with each site\'s id, name and '
        + 'address.',
      input: {
        fields: { type: 'string', in: 'query', required: false, maxLength: 200, pattern: '^[A-Za-z_]+(,[A-Za-z_]+)*$',
          description: 'Only these site fields, comma-separated, such as ID,name,URL.' },
      },
    },
    {
      name: 'posts_list', title: 'List posts or pages', effect: 'read', method: 'GET', path: '/sites/{site}/posts',
      description: 'List a site\'s posts or pages, newest first, with each one\'s id, title, status, date, address '
        + 'and excerpt.',
      input: {
        site,
        type: { type: 'string', in: 'query', required: false, maxLength: 4, enum: ['post', 'page', 'any'],
          description: 'post (the default), page, or any for both.' },
        status: { type: 'string', in: 'query', required: false, maxLength: 60,
          pattern: '^(publish|private|draft|pending|future|trash|any)(,(publish|private|draft|pending|future|trash))*$',
          description: 'Statuses to include, comma-separated: publish (the default), private, draft, pending, future, '
            + 'trash, or any.' },
        search: { type: 'string', in: 'query', required: false, minLength: 1, maxLength: 200,
          description: 'Only posts containing these words.' },
        number: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 100,
          description: 'How many to return, 1 to 100. Defaults to 20.' },
        page: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 1000,
          description: 'Page of results to return, counted from 1.' },
        order_by: { type: 'string', in: 'query', required: false, maxLength: 13,
          enum: ['date', 'modified', 'title', 'comment_count', 'ID'], description: 'Field to order by. Defaults to date.' },
        order: { type: 'string', in: 'query', required: false, maxLength: 4, enum: ['DESC', 'ASC'],
          description: 'DESC (newest first, the default) or ASC.' },
        after: { type: 'string', in: 'query', required: false, maxLength: 30,
          pattern: '^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}:\\d{2}(Z|[+-]\\d{2}:\\d{2})?)?$',
          description: 'Only posts dated after this time, such as 2026-11-01T00:00:00Z.' },
        before: { type: 'string', in: 'query', required: false, maxLength: 30,
          pattern: '^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}:\\d{2}(Z|[+-]\\d{2}:\\d{2})?)?$',
          description: 'Only posts dated before this time.' },
      },
    },
    {
      name: 'post_get', title: 'Read a post or page', effect: 'read', method: 'GET', path: '/sites/{site}/posts/{post_id}',
      description: 'Read one post or page with its title, content as HTML, status, categories, tags and address.',
      input: {
        site, post_id: postId,
        context: { type: 'string', in: 'query', required: false, maxLength: 7, enum: ['display', 'edit'],
          description: 'display (the default) returns the content as shown on the site; edit returns it as written.' },
      },
    },
    {
      name: 'post_draft_create', title: 'Write a draft post or page', effect: 'draft', method: 'POST',
      path: '/sites/{site}/posts/new',
      description: 'Create a new post or page on a site as a draft. A draft is not visible on the site until it is '
        + 'published with post_publish. Returns the new draft with its id.',
      input: {
        site,
        title: html('The title, as HTML.', true, 1000),
        content: html('The body, as HTML.', true, 500_000),
        excerpt: html('A short summary shown in lists, as HTML.', false, 5000),
        type: { type: 'string', in: 'body', required: false, maxLength: 4, enum: ['post', 'page'],
          description: 'post (the default) or page.' },
        categories: termList('Categories by name or id, comma-separated.'),
        tags: termList('Tags by name or id, comma-separated.'),
      },
      fixed: { body: { status: 'draft' } },
    },
    {
      name: 'post_publish', title: 'Publish a draft', effect: 'write', method: 'POST',
      path: '/sites/{site}/posts/{post_id}',
      description: 'Publish an existing draft post or page so it appears on the site. The person is asked to approve '
        + 'each publication first.',
      input: { site, post_id: postId },
      fixed: { body: { status: 'publish' } },
    },
  ],
  check: { operation: 'me_get', arguments: {} },
} satisfies ApiAppDefinitionInput
