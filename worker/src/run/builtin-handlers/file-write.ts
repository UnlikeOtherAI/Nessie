import { constants } from 'node:fs'
import { lstat, mkdir, open } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'

import { assertInsideSandbox, extractSandboxConfig, SandboxViolationError } from './sandbox.js'

const InputSchema = z.object({
  path: z.string().min(1),
  content: z.string(),
  encoding: z.enum(['utf8', 'base64']).default('utf8'),
  overwrite: z.boolean().default(false),
  createParents: z.boolean().default(false),
})

export type FileWriteInput = z.infer<typeof InputSchema>

export type FileWriteOutput = {
  path: string
  bytesWritten: number
  created: boolean
}

const TOOL_ID = 'file_write'

export class FileWriteOverwriteError extends Error {
  override readonly name = 'FileWriteOverwriteError'

  constructor(message: string) {
    super(message)
  }
}

const pathExists = async (target: string): Promise<boolean> => {
  try {
    await lstat(target)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false
    }
    throw error
  }
}

export const runFileWrite = async (
  rawArgs: unknown,
  transportConfig: unknown,
): Promise<FileWriteOutput> => {
  const input = InputSchema.parse(rawArgs)
  const sandbox = await extractSandboxConfig(transportConfig, TOOL_ID)
  const resolvedPath = await assertInsideSandbox(input.path, sandbox, TOOL_ID, 'write')

  const existed = await pathExists(resolvedPath)
  if (existed && !input.overwrite) {
    throw new FileWriteOverwriteError(
      `Refusing to overwrite existing file at "${resolvedPath}" without overwrite=true.`,
    )
  }

  if (input.createParents) {
    const parent = dirname(resolvedPath)
    await assertInsideSandbox(parent, sandbox, TOOL_ID, 'write')
    await mkdir(parent, { recursive: true })
    await assertInsideSandbox(resolvedPath, sandbox, TOOL_ID, 'write')
  }

  const buffer =
    input.encoding === 'base64'
      ? Buffer.from(input.content, 'base64')
      : Buffer.from(input.content, 'utf8')

  const noFollow = constants.O_NOFOLLOW ?? 0
  const flags = input.overwrite
    ? constants.O_CREAT | constants.O_TRUNC | constants.O_WRONLY | noFollow
    : constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | noFollow

  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(resolvedPath, flags, 0o666)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST') {
      throw new FileWriteOverwriteError(
        `Refusing to overwrite existing file at "${resolvedPath}" without overwrite=true.`,
      )
    }
    if (code === 'ELOOP') {
      throw new SandboxViolationError(
        `Tool ${TOOL_ID} refused to follow symbolic link at "${input.path}".`,
      )
    }
    throw error
  }
  try {
    const openedStat = await handle.stat()
    if (!openedStat.isFile()) {
      throw new SandboxViolationError(
        `Tool ${TOOL_ID} rejected non-regular file target "${input.path}".`,
      )
    }
    await handle.writeFile(buffer)
  } finally {
    await handle.close()
  }

  return {
    path: resolvedPath,
    bytesWritten: buffer.byteLength,
    created: !existed,
  }
}
