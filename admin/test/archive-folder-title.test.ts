import assert from 'node:assert/strict'
import test from 'node:test'
import { archiveFolderName } from '@nessie/schemas'
import { isArchiveFilename } from '../src/components/shared/file-icons'

test('the dialog names the same sibling folder for every supported archive suffix', () => {
  for (const suffix of ['zip', 'rar', 'tar', 'gz', 'tgz', 'tbz', 'tbz2', 'txz', '7z',
    'tar.gz', 'tar.bz2', 'tar.xz']) {
    const filename = `Photos.${suffix}`
    assert.equal(isArchiveFilename(filename), true)
    assert.equal(archiveFolderName(filename), 'Photos')
  }
})
