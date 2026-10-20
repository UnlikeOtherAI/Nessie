import { requireOptionalNativeModule } from 'expo-modules-core'
import { Platform } from 'react-native'
import type { NativeExportFile } from './native-file-export'

export const isNativeFileExportAvailable = (): boolean =>
  requireOptionalNativeModule('FileSystem') !== null
  && (Platform.OS === 'android' || requireOptionalNativeModule('ExpoSharing') !== null)

/** Private cache holds authenticated bytes only until the system export completes. */
export const createNativeExportFile = async (
  id: string,
  filename: string,
  mimeType: string,
): Promise<NativeExportFile> => {
  const { Directory, File, Paths } = await import('expo-file-system')
  const directory = new Directory(Paths.cache, `nessie-export-${id}`)
  directory.create()
  const file = new File(directory, filename)
  file.create()
  return {
    append: (base64) => file.write(base64, { encoding: 'base64', append: true }),
    remove: () => { if (directory.exists) directory.delete() },
    deliver: async (isCurrent) => {
      if (!isCurrent()) throw new Error('Retired file export')
      if (Platform.OS === 'android') {
        // Android's share sheet has no guaranteed Save entry. The document provider
        // picker provides a real destination without broad storage permission.
        const destination = await Directory.pickDirectoryAsync()
        if (!isCurrent()) throw new Error('Retired file export')
        const saved = destination.createFile(filename, mimeType)
        const reader = file.open()
        try {
          while ((reader.offset ?? 0) < (reader.size ?? 0)) {
            saved.write(reader.readBytes(192 * 1024), { append: true })
          }
        } catch (error) {
          saved.delete()
          throw error
        } finally { reader.close() }
      } else {
        const { isAvailableAsync, shareAsync } = await import('expo-sharing')
        if (!await isAvailableAsync() || !isCurrent()) throw new Error('File sharing unavailable')
        await shareAsync(file.uri, { mimeType })
      }
    },
  }
}
