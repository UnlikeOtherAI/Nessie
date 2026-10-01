import assert from 'node:assert/strict'
import { withTeamAuthority } from '@nessie/runtime'
import type { TeamAdmission } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'

type Tool = { id: string; toolId: string; builtin: boolean; enabled: boolean }

/** The actual owning Team surfaces remain the source of mutable builtin settings. */
export const exerciseOriginalTeamTools = async (input: {
  prisma: PrismaClient
  admit: (index: number) => Promise<TeamAdmission>
  api: (index: number, path: string) => Promise<{ status: number; data: unknown }>
  teamIds: readonly string[]
}): Promise<void> => {
  const tools: Tool[] = []
  for (const index of [0, 1]) {
    const response = await input.api(index, '/api/tools/registry')
    assert.equal(response.status, 200, 'The actual Team tool registry must remain reachable.')
    const entries = response.data as Tool[]
    const tool = entries.find((entry) => entry.toolId === 'nessie_link' && entry.builtin)
    assert.ok(tool)
    assert.equal(tool.enabled, true)
    tools.push(tool)
    await withTeamAuthority(await input.admit(index), async () => {
      const row = await input.prisma.toolRegistryEntry.findUnique({ where: { id: tool.id } })
      assert.equal(row?.teamId, input.teamIds[index])
      assert.equal(row?.dataKind, 'TEAM_TOOL')
    })
  }
  assert.notEqual(tools[0]!.id, tools[1]!.id)
  await withTeamAuthority(await input.admit(0), async () => {
    const changed = await input.prisma.toolRegistryEntry.updateMany({ where: { id: tools[0]!.id },
      data: { enabled: false } })
    assert.equal(changed.count, 1)
    assert.equal(await input.prisma.toolRegistryEntry.findUnique({ where: { id: tools[1]!.id } }), null)
  })
  await withTeamAuthority(await input.admit(1), async () => {
    assert.equal(await input.prisma.toolRegistryEntry.findUnique({ where: { id: tools[0]!.id } }), null)
    assert.equal((await input.prisma.toolRegistryEntry.updateMany({ where: { id: tools[0]!.id },
      data: { enabled: true } })).count, 0)
  })
  for (const index of [0, 1]) {
    const available = await input.api(index, '/api/tools')
    assert.equal(available.status, 200)
    assert.equal((available.data as { id: string }[]).some((tool) => tool.id === 'nessie_link'), index === 1)
    // Reopening the registry must preserve A's disabled setting.
    const reopened = await input.api(index, '/api/tools/registry')
    assert.equal(reopened.status, 200)
    assert.equal((reopened.data as Tool[]).find((tool) => tool.toolId === 'nessie_link')?.enabled, index === 1)
  }
}
