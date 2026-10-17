import assert from 'node:assert/strict'

/** Distinguish the cold directory from the existing successful read-ack refresh. */
export const channelReadProof = (records, { channelId, threadId, denied = false }) => {
  const paths = ['/api/channels', `/api/channels/${channelId}`]
  const reads = records.filter(({ method, url }) => method === 'GET' && paths.includes(url))
  const directory = reads.filter(({ url }) => url === paths[0])
  const detail = reads.filter(({ url }) => url === paths[1])
  const acknowledgements = records.filter(({ method, url }) =>
    method === 'POST' && /^\/api\/threads\/[^/]+\/read$/.test(url))
  assert.equal(detail.length, 1, 'one real direct-doorway attempt')
  assert.ok(reads.every(({ state }) => state === 'completed'), 'every controlled read must finish')
  assert.equal(directory[0]?.status, 200)
  if (denied) {
    assert.ok([403, 404].includes(detail[0]?.status), 'the direct doorway must be denied or absent')
    assert.equal(acknowledgements.length, 0, 'a denied room never acknowledges a thread read')
    assert.equal(directory.length, 1, 'one directory attempt for a denied doorway')
    return { reads, acknowledgements, initialDirectoryIds: directory.map(({ id }) => id),
      readAckDirectoryIds: [], directoryAttempts: directory.length }
  }
  assert.equal(detail[0]?.status, 200)
  assert.ok(acknowledgements.length <= 1, 'at most one owning read acknowledgement')
  const acknowledgement = acknowledgements[0]
  if (acknowledgement) {
    assert.equal(acknowledgement.url, `/api/threads/${threadId}/read`)
    assert.equal(acknowledgement.state, 'completed', 'the owning acknowledgement must finish')
    assert.ok(acknowledgement.status >= 200 && acknowledgement.status < 300,
      'only a successful owning acknowledgement permits an additional directory read')
    const initial = directory.filter(({ startedMs }) => startedMs < acknowledgement.startedMs)
    const following = directory.filter(({ startedMs }) => startedMs >= acknowledgement.startedMs)
    assert.equal(initial.length, 1, 'exactly one initial directory attempt before the owning read POST')
    assert.ok(following.length <= 1, 'at most one directory refresh for the owning acknowledgement')
    assert.ok(following.every(({ startedMs }) => startedMs >= acknowledgement.endedMs),
      'the directory refresh follows the completed acknowledgement')
    return { reads, acknowledgements, initialDirectoryIds: initial.map(({ id }) => id),
      readAckDirectoryIds: following.map(({ id }) => id), directoryAttempts: directory.length }
  }
  assert.equal(directory.length, 1, 'one directory attempt when there is no owning acknowledgement')
  return { reads, acknowledgements, initialDirectoryIds: directory.map(({ id }) => id),
    readAckDirectoryIds: [], directoryAttempts: directory.length }
}
