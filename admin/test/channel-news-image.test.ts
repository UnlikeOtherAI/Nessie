import assert from 'node:assert/strict'
import test from 'node:test'
import { newsImagePath } from '../src/components/features/announcements/article-input.js'

const updatedAt = '2026-12-24T10:00:00.000Z'
const id = '0b7f7c1e-8d1a-4f0e-9a3b-2a4c6d8e0f12'

// The address the upload route stores. It needs the person's sign-in and lives on the API origin.
test('an uploaded News picture is read through the API, not put straight into an image tag', () => {
  assert.equal(newsImagePath({ imageUrl: `/api/news/${id}/image`, updatedAt }),
    `/api/news/${id}/image?v=2026-12-24T10%3A00%3A00.000Z`)
})

test('a picture hosted elsewhere, and no picture, are left as they are', () => {
  assert.equal(newsImagePath({ imageUrl: 'https://images.example.test/a.png', updatedAt }), null)
  assert.equal(newsImagePath({ imageUrl: null, updatedAt }), null)
})
