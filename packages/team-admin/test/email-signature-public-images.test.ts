import { publicEmailPictureKey } from '../src/email-picture-public.js'
import assert from 'node:assert/strict'
import test from 'node:test'

import { QuotaExceededError } from '@nessie/runtime'

import {
  renderEmailSignature,
  SIGNATURE_INLINE_IMAGE_MAX_BYTES,
  signaturePublicAssetUrl,
} from '../src/email-signature.js'
import {
  publishSignaturePublicImages,
  SignaturePublicImageError,
  unpublishStaleSignaturePublicImages,
} from '../src/email-signature-admin.js'

/*
 * Pictures too big to ride inside the email link their public copy in the
 * object store when the deployment publishes one (docs/standards/email-signatures.md),
 * and the API mirror otherwise.
 */

const ORG = '11111111-1111-4111-8111-111111111111'
const BIG = 'bbbbbbbb-2222-4333-8444-555555555555'
const SMALL = 'aaaaaaaa-2222-4333-8444-555555555555'
const API = 'https://api.nessie.test'
const ASSETS = 'https://assets.nessie.test/nessie'
const attribution = { organizationId: ORG, actorId: 'admin', actorType: 'user' as const }

const bigKey = publicEmailPictureKey('email-signature', ORG, BIG, 'image/jpeg')!
const render = (publicAssetUrl: string | null | undefined, publicKey: string | null) => renderEmailSignature({
  bodyMarkdown: `![Small](/api/attachments/${SMALL}) ![Big](/api/attachments/${BIG})`,
  values: {}, publicApiOrigin: API, publicAssetUrl,
  publishedImages: new Map([
    [SMALL, { imageId: 'pub-small', mime: 'image/png', sizeBytes: 100, publicKey: null }],
    [BIG, { imageId: 'pub-big', mime: 'image/jpeg', sizeBytes: SIGNATURE_INLINE_IMAGE_MAX_BYTES + 1, publicKey }],
  ]),
})!

test('the public key names the organisation, the attachment and the type', () => {
  assert.equal(bigKey, `public/email-signature/${ORG}/${BIG}.jpg`)
  assert.equal(publicEmailPictureKey('email-signature', ORG, SMALL, 'IMAGE/PNG; charset=binary'),
    `public/email-signature/${ORG}/${SMALL}.png`)
  assert.equal(publicEmailPictureKey('email-signature', ORG, SMALL, 'image/gif')?.endsWith('.gif'), true)
  assert.equal(publicEmailPictureKey('email-signature', ORG, SMALL, 'image/webp')?.endsWith('.webp'), true)
  assert.equal(publicEmailPictureKey('email-signature', ORG, SMALL, 'image/svg+xml'), null)
})

test('the configured asset URL is read from the environment, trimmed and without a trailing slash', () => {
  assert.equal(signaturePublicAssetUrl({}), null)
  assert.equal(signaturePublicAssetUrl({ NESSIE_STORAGE_PUBLIC_ASSET_URL: '  ' }), null)
  assert.equal(signaturePublicAssetUrl({ NESSIE_STORAGE_PUBLIC_ASSET_URL: `${ASSETS}/` }), ASSETS)
})

test('a large picture links its public copy when the store publishes it, the API mirror otherwise', () => {
  const published = render(ASSETS, bigKey)
  assert.match(published.html, new RegExp(`src="${ASSETS}/${bigKey}"`))
  assert.equal(published.inlineImages.length, 1)
  assert.equal(published.inlineImages[0]!.attachmentId, SMALL)
  // Unset: exactly the API mirror, as before.
  for (const html of [render(null, bigKey).html, render(undefined, bigKey).html]) {
    assert.match(html, /src="https:\/\/api\.nessie\.test\/api\/email-signature\/images\/pub-big"/)
    assert.doesNotMatch(html, /assets\.nessie\.test/)
  }
  // A picture saved before the store published copies has none to link.
  assert.match(render(ASSETS, null).html, /src="https:\/\/api\.nessie\.test\/api\/email-signature\/images\/pub-big"/)
})

const recordingFiles = (failing: Record<string, Error | null> = {}) => {
  const calls: string[] = []
  return {
    calls,
    files: {
      publishPublicObject: async (attachmentId: string, organizationId: string, publicKey: string) => {
        calls.push(`publish ${publicKey}`)
        if (attachmentId in failing) {
          const error = failing[attachmentId]
          if (error) throw error
          return null
        }
        return { publicKey, mime: 'image/png', bytesWritten: organizationId.length }
      },
      unpublishPublicObject: async (publicKey: string) => {
        calls.push(`unpublish ${publicKey}`)
        if (publicKey.includes('broken')) throw new Error('store down')
      },
    },
  }
}

test('publishing is all or nothing and undoes only the copies it made', async () => {
  const smallKey = publicEmailPictureKey('email-signature', ORG, SMALL, 'image/png')!
  const ok = recordingFiles()
  const keys = await publishSignaturePublicImages(ok.files, { organizationId: ORG, attribution, previousKeys: [],
    attachments: [{ id: SMALL, mime: 'image/png' }, { id: BIG, mime: 'image/jpeg' }] })
  assert.deepEqual([...keys], [[SMALL, smallKey], [BIG, bigKey]])

  // The big picture fails: the small one's new copy is removed, a copy held before is kept.
  for (const [failure, quota] of [[new QuotaExceededError('full', 1n, 1n), true], [null, false]] as const) {
    const failing = recordingFiles({ [BIG]: failure })
    await assert.rejects(publishSignaturePublicImages(failing.files, { organizationId: ORG, attribution,
      previousKeys: [], attachments: [{ id: SMALL, mime: 'image/png' }, { id: BIG, mime: 'image/jpeg' }] }),
    (error: unknown) => error instanceof SignaturePublicImageError && error.quotaExceeded === quota
      && error.attachmentIds.join() === BIG)
    assert.deepEqual(failing.calls, [`publish ${smallKey}`, `publish ${bigKey}`, `unpublish ${smallKey}`])
  }
  const kept = recordingFiles({ [BIG]: new Error('store down') })
  await assert.rejects(publishSignaturePublicImages(kept.files, { organizationId: ORG, attribution,
    previousKeys: [smallKey], attachments: [{ id: SMALL, mime: 'image/png' }, { id: BIG, mime: 'image/jpeg' }] }),
  SignaturePublicImageError)
  assert.equal(kept.calls.includes(`unpublish ${smallKey}`), false)
})

test('after the save, copies no picture holds any more are removed and a failure is only reported', async () => {
  const held = `public/email-signature/${ORG}/kept.png`
  const db = { emailSignatureImage: { findMany: async () => [{ publicKey: held }] } } as never
  const { calls, files } = recordingFiles()
  const errors: string[] = []
  const stale = await unpublishStaleSignaturePublicImages(db, files, { organizationId: ORG, attribution,
    previousKeys: [held, `public/email-signature/${ORG}/gone.png`, `public/email-signature/${ORG}/broken.png`],
    onError: (key) => errors.push(key) })
  assert.deepEqual(stale, [`public/email-signature/${ORG}/gone.png`, `public/email-signature/${ORG}/broken.png`])
  assert.deepEqual(calls, stale.map((key) => `unpublish ${key}`))
  assert.deepEqual(errors, [`public/email-signature/${ORG}/broken.png`])
})
