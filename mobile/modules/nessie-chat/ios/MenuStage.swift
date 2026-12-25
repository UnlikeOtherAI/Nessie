import NessieUI

/// The stage a row stands for, when the list sent one: its face, or its icon by the web's name for it.
func menuStage(_ entry: MenuEntry) -> NessieStage? {
  guard let tone = entry.tone else { return nil }
  let icon = entry.icon == "circleCheck" ? .checkCircle : entry.icon.flatMap(NessieIconName.init(rawValue:))
  return NessieStage(
    face: entry.face.flatMap(NessieFace.init(rawValue:)), icon: icon ?? .lifecycleStage, color: entry.color,
    tone: NessieTone(rawValue: tone) ?? .accent)
}
