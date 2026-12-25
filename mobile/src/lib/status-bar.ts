export type NativeStatusBarStyle = 'light' | 'dark'

export const statusBarStyleForScheme = (scheme: unknown): NativeStatusBarStyle | null => {
  if (scheme === 'light') return 'dark'
  if (scheme === 'dark') return 'light'
  return null
}

// The style that reads on whatever the frame draws behind the status bar.
export const statusBarStyleForNativeBackdrop = (
  nativeBackdropIsDark: boolean,
): NativeStatusBarStyle => nativeBackdropIsDark ? 'light' : 'dark'
