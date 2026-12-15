import { createAppearanceFixture } from './fixtures.mjs'

export const PROJECT_PICTURE_ID = '55555555-5555-4555-8555-555555555551'
const secondPictureId = '55555555-5555-4555-8555-555555555552'
const mark = (first, second) => '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">'
  + `<rect width="64" height="64" fill="${first}"/><path d="M8 8h24v48H8zM32 32h24v24H32z" fill="${second}"/></svg>`

export const createProjectIconsFixture = async () => {
  const base = await createAppearanceFixture()
  const project = base.state.projects[0]
  base.state.projects = [
    { ...project, avatarEmoji: '🚀', avatarAttachmentId: null },
    { ...project, id: '12345678-1234-4234-8234-123456789013', name: 'Design system',
      avatarEmoji: null, avatarAttachmentId: PROJECT_PICTURE_ID },
    { ...project, id: '12345678-1234-4234-8234-123456789014', name: 'Internal tools',
      avatarEmoji: null, avatarAttachmentId: null },
    { ...project, id: '12345678-1234-4234-8234-123456789015', name: 'Mobile app',
      avatarEmoji: null, avatarAttachmentId: secondPictureId },
  ]
  base.preferences[0].navigationSections = { [base.teamId]: [
    ...base.state.projects.slice(0, 3).map(item => `project:${item.id}`),
    'channels', 'comms', 'projects', 'knowledge', 'admin', 'search',
  ] }
  base.state.failPictures = false
  base.state.pictureRequests = []
  return { ...base, respond: (route, request) => {
    const path = new URL(request.url()).pathname
    const picture = path.startsWith('/api/attachments/')
    if (picture) {
      base.state.pictureRequests.push({ path, authorization: request.headers().authorization })
      return base.state.failPictures ? route.fulfill({ status: 503, json: { error: { message: 'Unavailable' } } })
        : route.fulfill({ contentType: 'image/svg+xml', body: path.endsWith(PROJECT_PICTURE_ID)
          ? mark('#2563eb', '#a3e635') : mark('#7c3aed', '#fb923c') })
    }
    const current = base.state.projects.find(item => path === `/api/v1/tasks/projects/${item.id}`)
    if (current) {
      if (request.method() === 'PATCH') Object.assign(current, request.postDataJSON())
      return route.fulfill({ json: { data: request.method() === 'GET'
        ? { access: 'full', id: current.id, name: current.name, description: current.description ?? null,
          visibility: current.visibility ?? 'public', members: [], viewerIsMember: true, project: current } : current } })
    }
    return base.respond(route, request)
  } }
}
