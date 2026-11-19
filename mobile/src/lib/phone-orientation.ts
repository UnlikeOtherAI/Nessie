export const LARGE_DISPLAY_MIN_SHORT_EDGE_DP = 600

type PhoneDimensions = {
  height: number
  width: number
}

type NativeDisplayOrientationTarget = PhoneDimensions & {
  isPad: boolean
}

// Use the physical display's shorter edge so a tall phone or foldable cover
// stays portrait while an unfolded inner display can rotate in either posture.
export const supportsLargeDisplayRotation = ({
  height,
  isPad,
  width,
}: NativeDisplayOrientationTarget): boolean => (
  isPad || Math.min(width, height) >= LARGE_DISPLAY_MIN_SHORT_EDGE_DP
)

export const isLandscape = ({ height, width }: PhoneDimensions): boolean => width > height

export const isLargeLandscapeWindow = ({ height, width }: PhoneDimensions): boolean => (
  height >= LARGE_DISPLAY_MIN_SHORT_EDGE_DP && isLandscape({ height, width })
)
