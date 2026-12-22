import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'

// Only open the checked-in example, never an archive supplied by a client.
// Fail the first preview so selecting the same file again has an observable result.
export async function createNativeThemeFixture() {
  const archive = await readFile(new URL('../../../docs/examples/themes/skoda-dark.zip', import.meta.url))
  const zip = await JSZip.loadAsync(archive)
  const manifest = JSON.parse(await zip.file('theme.json').async('string'))
  const logos = {}
  for (const [key, filename] of Object.entries(manifest.logos)) {
    const png = await zip.file(filename).async('nodebuffer')
    logos[key] = { data: png.toString('base64'), width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
  }
  const file = { name: 'skoda-dark.zip', type: 'application/zip', data: archive.toString('base64'), size: archive.length }
  const grants = { canManageTeam: false, canManageOrganization: false }
  const writes = []
  const previews = []
  const path = '/api/v1/identity/themes'
  const respond = route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const reply = data => route.fulfill({ json: { data } })
    if (pathname === path && request.method() === 'GET') {
      return reply({ themes: [], organizationDefault: null, teamDefault: null, effectiveDefault: 'daylight', ...grants })
    }
    if (pathname === path + '/example') return reply({ archive: file.data })
    if (request.method() !== 'POST' || ![path, path + '/preview'].includes(pathname)) return
    const body = request.postDataJSON()
    if (pathname === path + '/preview') {
      previews.push(body)
      if (previews.length > 1 && body.archive === file.data) return reply({ manifest, logos })
    } else if (body.archive === file.data) {
      writes.push(body)
      return reply({})
    }
    return route.fulfill({ status: 400, json: { error: { code: 'BAD_REQUEST', message: 'Invalid request.' } } })
  }
  return { respond, grants, previews, writes, file }
}
