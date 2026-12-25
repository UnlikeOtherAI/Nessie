/** `NessieTabBar` draws a 1dp divider above its 64dp Android bar. */
export const ANDROID_DOCK_HEIGHT = 65

/** What the dock covers at the bottom of the window, over the system's own inset. */
export const androidDockClearance = (bottomInset: number, dockShown: boolean): number =>
  bottomInset + (dockShown ? ANDROID_DOCK_HEIGHT : 0)
