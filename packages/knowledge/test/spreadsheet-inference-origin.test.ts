import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { parseA1Range } from '@nessie/schemas'

import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import {
  applySpreadsheetBatch,
  createEmptyWorkbook,
  createSpreadsheetModelCache,
  createSpreadsheetPage,
  createSpreadsheetService,
  createSpreadsheetSnapshot,
  completeSpreadsheetImport,
  stageSpreadsheetImport,
  readSpreadsheetRange,
  restoreSpreadsheetVersion,
} from '../src/spreadsheet/index.js'
import {
  captureSpreadsheetInferenceOrigin,
  readSpreadsheetInferenceOrigin,
} from '../src/spreadsheet/inference-origin.js'
import {
  dbAvailable,
  seedSpreadsheetFixture,
  userActor,
} from './spreadsheet-support.ts'

const dbTest = dbAvailable ? test : test.skip

dbTest('a saved workbook version keeps the admitted head writer through worker-style compaction', async () => {
  const seed = await seedSpreadsheetFixture('sheet-origin')
  const captured: unknown[] = []
  const provider = createNativeKnowledgeProvider(seed.prisma)
  const service = createSpreadsheetService({
    prisma: seed.prisma,
    fileService: seed.files,
    cache: createSpreadsheetModelCache(),
    createPage: provider.createPage,
    createPageInTransaction: provider.createPageInTransaction,
    addSpreadsheetVersionInTransaction: async (tx, input) => {
      captured.push(input.inferenceOrigin)
      return provider.addSpreadsheetVersionInTransaction(tx, input)
    },
    addFileVersion: async (input) => {
      captured.push(input.inferenceOrigin)
      return provider.addFileVersion(input)
    },
  })
  try {
    const team = await seed.prisma.team.create({
      data: { projectId: seed.projectId, name: 'Admitted team' },
    })
    await seed.prisma.project.update({
      where: { id: seed.projectId }, data: { teamId: team.id },
    })
    const page = await createSpreadsheetPage(service, {
      organizationId: seed.organizationId,
      projectId: seed.projectId,
      spaceId: seed.spaceId,
      title: 'Admitted workbook',
      authorId: seed.userId,
      authorType: 'user',
      createdBy: seed.userId,
    })
    const admitted = {
      organizationId: seed.organizationId,
      teamId: team.id,
      userId: seed.userId,
      actorType: 'user' as const,
      actorId: seed.userId,
      requestId: randomUUID(),
      uoaIdentity: {
        subject: `test-${seed.userId}`,
        organizationId: seed.organizationId,
        teamId: team.id,
        tokenVersion: 1,
      },
    }
    const client = createEmptyWorkbook('Sheet1')
    client.native.flushSendQueue()
    client.model.setUserInput(0, 1, 1, 'saved value')
    const diffs = Buffer.from(client.native.flushSendQueue())
    await applySpreadsheetBatch(service, {
      organizationId: seed.organizationId,
      pageId: page.id,
      clientOpId: randomUUID(),
      actor: userActor(seed),
      attribution: admitted,
      source: { kind: 'client', baseSeq: 0, diffs },
    }, { structuralKind: null, sheetIndexes: [0], cellCount: 1, touched: [] })
    const head = await seed.prisma.spreadsheetHead.findUniqueOrThrow({ where: { pageId: page.id } })
    assert.equal(Number(head.headSeq), 1)
    const scope = { organizationId: page.organizationId, teamId: team.id }
    const saved = readSpreadsheetInferenceOrigin(head.inferenceOrigin, scope, 1)
    assert.equal(saved?.userId, seed.userId)
    assert.deepEqual(saved?.uoaIdentity, admitted.uoaIdentity)
    assert.throws(() => readSpreadsheetInferenceOrigin(head.inferenceOrigin, scope, 2))

    await createSpreadsheetSnapshot(service, {
      organizationId: seed.organizationId,
      pageId: page.id,
      actor: userActor(seed),
      // The compactor has no person's live UOA session; it must use the
      // already captured head writer, never its own requester-shaped data.
      attribution: { organizationId: seed.organizationId } as typeof admitted,
      reason: 'compaction',
      changeComment: 'automatic compaction',
    })
    assert.deepEqual(captured, [saved])

    const second = createEmptyWorkbook('Sheet1')
    second.native.flushSendQueue()
    second.model.setUserInput(0, 1, 1, 'new unadmitted writer')
    await applySpreadsheetBatch(service, {
      organizationId: seed.organizationId,
      pageId: page.id,
      clientOpId: randomUUID(),
      actor: userActor(seed),
      attribution: { organizationId: seed.organizationId } as typeof admitted,
      source: { kind: 'client', baseSeq: 1, diffs: Buffer.from(second.native.flushSendQueue()) },
    }, { structuralKind: null, sheetIndexes: [0], cellCount: 1, touched: [] })
    const later = await seed.prisma.spreadsheetHead.findUniqueOrThrow({ where: { pageId: page.id } })
    assert.equal(Number(later.headSeq), 2)
    assert.equal(later.inferenceOrigin, null, 'an unadmitted write clears previous authority')
    await createSpreadsheetSnapshot(service, {
      organizationId: seed.organizationId,
      pageId: page.id,
      actor: userActor(seed),
      attribution: admitted,
      reason: 'named',
      changeComment: 'later manual save',
    })
    assert.equal(captured.at(-1), null,
      'even an admitted snapshot caller cannot replace the unadmitted head writer')

    const folder = await provider.createPage({
      organizationId: seed.organizationId, projectId: seed.projectId, spaceId: seed.spaceId,
      title: 'Interviews', kind: 'folder', authorId: seed.userId, authorType: 'user', createdBy: seed.userId,
    })
    const importedIds = new Set<string>()
    for (let index = 1; index <= 5; index += 1) {
      const staged = await stageSpreadsheetImport(service, {
        organizationId: seed.organizationId,
        projectId: seed.projectId,
        spaceId: seed.spaceId,
        title: `Interview ${index}`,
        parentPageId: folder.id,
        filename: 'values.csv',
        bytes: Buffer.from('Speaker,Transcript\nJana,"Dobrý den, jak se máte?"\nAlex,"Doing well\nthanks"\n'),
        actor: userActor(seed),
        attribution: admitted,
        createdBy: seed.userId,
      })
      assert.equal(staged.page.parentPageId, folder.id)
      assert.equal(staged.page.teamId, null, 'project visibility does not require a direct team field')
      importedIds.add(staged.page.id)
      const stagedHead = await seed.prisma.spreadsheetHead.findUniqueOrThrow({
        where: { pageId: staged.page.id },
      })
      assert.equal(readSpreadsheetInferenceOrigin(stagedHead.inferenceOrigin, {
        organizationId: staged.page.organizationId, teamId: team.id,
      }, 0)?.userId,
        seed.userId)
      const completed = await completeSpreadsheetImport(service, {
        organizationId: seed.organizationId,
        pageId: staged.page.id,
        attachmentId: staged.attachmentId,
        filename: 'values.csv',
        actor: userActor(seed),
        attribution: { organizationId: seed.organizationId } as typeof admitted,
      })
      const importedHead = await seed.prisma.spreadsheetHead.findUniqueOrThrow({
        where: { pageId: staged.page.id },
      })
      assert.equal(readSpreadsheetInferenceOrigin(importedHead.inferenceOrigin, {
        organizationId: staged.page.organizationId, teamId: team.id,
      }, 1)?.userId,
        seed.userId)
      assert.deepEqual(captured.at(-1), saved)
      const range = await readSpreadsheetRange(service, {
        organizationId: seed.organizationId, pageId: staged.page.id, sheet: 0, range: parseA1Range('B2:B3'),
      })
      assert.equal(range.rows[0]?.[0]?.value, 'Dobrý den, jak se máte?')
      assert.equal(range.rows[1]?.[0]?.value, 'Doing well\nthanks')
      if (index === 1) {
        await restoreSpreadsheetVersion(service, {
          organizationId: seed.organizationId, pageId: staged.page.id, versionId: completed.versionId,
          actor: userActor(seed), attribution: admitted,
        })
      }
    }
    assert.equal(importedIds.size, 5)
    await assert.rejects(stageSpreadsheetImport(service, {
      organizationId: seed.organizationId, projectId: seed.projectId, spaceId: seed.spaceId,
      title: 'Wrong team', filename: 'refused.csv', bytes: Buffer.from('A,B\n1,2\n'),
      actor: userActor(seed), attribution: { ...admitted, teamId: randomUUID() }, createdBy: seed.userId,
    }), /does not match the admitted write/)

    const delayed = await stageSpreadsheetImport(service, {
      organizationId: seed.organizationId,
      projectId: seed.projectId,
      spaceId: seed.spaceId,
      title: 'Delayed import',
      filename: 'values.csv',
      bytes: Buffer.from('Name,Value\nA,1\n'),
      actor: userActor(seed),
      attribution: admitted,
      createdBy: seed.userId,
    })
    const edit = createEmptyWorkbook('Sheet1')
    edit.native.flushSendQueue()
    edit.model.setUserInput(0, 1, 1, 'already edited')
    await applySpreadsheetBatch(service, {
      organizationId: seed.organizationId,
      pageId: delayed.page.id,
      clientOpId: randomUUID(),
      actor: userActor(seed),
      attribution: admitted,
      source: { kind: 'client', baseSeq: 0, diffs: Buffer.from(edit.native.flushSendQueue()) },
    }, { structuralKind: null, sheetIndexes: [0], cellCount: 1, touched: [] })
    await assert.rejects(completeSpreadsheetImport(service, {
      organizationId: seed.organizationId,
      pageId: delayed.page.id,
      attachmentId: delayed.attachmentId,
      filename: 'values.csv',
      actor: userActor(seed),
      attribution: { organizationId: seed.organizationId } as typeof admitted,
    }), /changed before its import/)
  } finally {
    await seed.teardown()
  }
})

test('a mismatched actor or scope cannot be stored as a spreadsheet origin', () => {
  const organizationId = randomUUID()
  const teamId = randomUUID()
  const userId = randomUUID()
  const attribution = {
    organizationId,
    teamId,
    userId,
    actorType: 'user' as const,
    actorId: userId,
    requestId: randomUUID(),
    uoaIdentity: { subject: `test-${userId}`, organizationId, teamId, tokenVersion: 1 },
  }
  const actor = { type: 'user' as const, id: userId, displayName: 'Tester' }
  const page = { organizationId, teamId }
  assert.ok(captureSpreadsheetInferenceOrigin({ attribution, actor, page, seq: 1 }))
  assert.throws(() => captureSpreadsheetInferenceOrigin({
    attribution: { ...attribution, teamId: randomUUID() }, actor, page, seq: 1,
  }))
  assert.throws(() => captureSpreadsheetInferenceOrigin({
    attribution: { ...attribution, actorId: randomUUID() }, actor, page, seq: 1,
  }))
  assert.equal(captureSpreadsheetInferenceOrigin({
    attribution: { ...attribution, uoaIdentity: undefined }, actor, page, seq: 1,
  }), null)
})
