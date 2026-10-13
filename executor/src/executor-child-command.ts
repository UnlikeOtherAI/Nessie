import path from 'node:path'

export type ExecutorChildRuntime = {
  execPath: string; execArgv: readonly string[]; entry: string; packaged: boolean
}

/** Every compiled child of a managed Linux release joins the same native launcher. */
export const executorChildCommand = (
  runtime: ExecutorChildRuntime, arguments_: readonly string[], platform: NodeJS.Platform = process.platform,
): string[] => {
  const { dirname, join, resolve } = platform === 'linux' ? path.posix : path
  if (platform === 'linux' && runtime.packaged) {
    const directory = dirname(resolve(runtime.execPath))
    if (/^\/usr\/lib\/nessie-executor\/releases\/[a-f0-9]{64}$/u.test(directory)) {
      if (runtime.execArgv.length !== 0 || resolve(runtime.entry) !== join(directory, 'nessie-executor.cjs')
        || resolve(runtime.execPath) !== join(directory, 'nessie-executor-runtime')) {
        throw new Error('A managed executor child must use its fixed release without Node loader arguments.')
      }
      return [join(directory, 'nessie-executor-native'), 'managed-runtime', '--', ...arguments_]
    }
  }
  // Development and older local-only packages keep their existing command.
  // They cannot satisfy the independent personal runtime inventory.
  return [runtime.execPath, ...runtime.execArgv, runtime.entry, ...arguments_]
}
