// Android's Compose `ShellDock` uses design-system icons rather than off-screen
// SVG snapshots, so Metro never bundles `react-native-svg` on Android.
export type PictureColors = { ink: string; muted: string; surface: string }
export const ProjectTabPictures = (): null => null
