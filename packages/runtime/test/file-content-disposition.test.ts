import assert from 'node:assert/strict'
import test from 'node:test'
import { validateHeaderValue } from 'node:http'
import { S3Storage } from '../src/storage/s3.js'
import { fileContentDisposition } from '../src/storage/content-disposition.js'

const filename = `Hotel — český 'report' (final)*.md`

test('Unicode and quoted filenames remain safe and recoverable in HTTP headers', () => {
  const header = fileContentDisposition('attachment', filename)
  assert.doesNotThrow(() => validateHeaderValue('content-disposition', header))
  assert.equal(decodeURIComponent(header.split("filename*=UTF-8''")[1]!), filename)
  assert.doesNotMatch(fileContentDisposition('inline', 'a"\\b\r\nc.pdf'), /[\r\n]/)
})

test('signed object downloads pin the same Unicode-safe disposition', async () => {
  const storage = new S3Storage({
    provider: 's3', bucket: 'test', region: 'us-east-1',
    endpoint: 'https://internal.example', publicEndpoint: 'https://objects.example',
    accessKeyId: 'test-access', secretAccessKey: 'test-secret', forcePathStyle: true,
  })
  assert.ok(storage.signedDownloadUrl)
  const url = await storage.signedDownloadUrl('key', {
    disposition: 'attachment', filename, mime: 'text/markdown', expiresInSeconds: 60,
  })
  assert.equal(
    new URL(url).searchParams.get('response-content-disposition'),
    fileContentDisposition('attachment', filename),
  )
})
