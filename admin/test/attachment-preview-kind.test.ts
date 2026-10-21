import assert from 'node:assert/strict'
import test from 'node:test'
import { attachmentPreviewKind } from '../src/components/shared/attachment-preview-kind'

test('common code and data files open as inert text across declared and generic upload types', () => {
  for (const [filename, mime] of [
    ['settings.json', 'application/json; charset=utf-8'], ['source.js', 'application/javascript'],
    ['component.TSX', 'application/octet-stream'], ['settings.yaml', 'application/yaml'],
    ['document.xml', 'application/vnd.example+xml'], ['page.html', 'text/html'], ['drawing.svg', 'image/svg+xml'],
  ]) assert.equal(attachmentPreviewKind({ filename: filename!, mime: mime! }), 'text', filename)
})

test('specific binary types do not become text because of a misleading filename', () => {
  assert.equal(attachmentPreviewKind({ filename: 'report.txt', mime: 'application/pdf' }), 'pdf')
  assert.equal(attachmentPreviewKind({ filename: 'archive.ts', mime: 'application/zip' }), 'unsupported')
  assert.equal(attachmentPreviewKind({ filename: 'unknown.bin', mime: 'application/octet-stream' }), 'unsupported')
  assert.equal(attachmentPreviewKind({ filename: 'photo.png', mime: 'image/png' }), 'image')
  assert.equal(attachmentPreviewKind({ filename: 'recording.mp4', mime: 'video/mp4' }), 'video')
  assert.equal(attachmentPreviewKind({ filename: 'recording.m4a', mime: 'audio/mp4' }), 'audio')
})
