// The picture an area's lead page opens with: the same scene as the area's
// card on the homepage (home/suite.tsx), so the card and the page it opens
// read as one place. Decorative: the page's title and words say what it is.
import { areaArt, type SolutionAreaKey } from '../../home/content'

export const AreaHero = ({ area }: { area: SolutionAreaKey }) => {
  const { height, src, width } = areaArt(area)
  return <img alt="" className="n-area-hero" decoding="async" fetchPriority="high" height={height} src={src} width={width} />
}
