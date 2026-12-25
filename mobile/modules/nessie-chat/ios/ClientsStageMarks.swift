import NessieUI
import SwiftUI

/// The tone of a stage whose team chose no colour, decided by its key as the web's `lifecycleStageTone` does.
func lifecycleStageTone(_ key: String) -> NessieTone {
  let known: [String: NessieTone] = [
    "lead": .info, "prospect": .info, "active": .warning, "customer": .success, "partner": .accent,
    "former": .neutral, "other": .neutral
  ]
  if let tone = known[key.lowercased()] { return tone }
  var hash: UInt32 = 0x811c9dc5
  for unit in key.utf16 { hash = (hash ^ UInt32(unit)) &* 0x01000193 }
  return [NessieTone.info, .success, .warning, .accent][Int(hash % 4)]
}

private let stageFaces: [String: NessieFace] = [
  "uncontacted": .smile, "cold": .meh, "prospect": .smilePlus, "client": .laugh, "rejected": .frown,
  "cancelled": .annoyed, "other": .meh
]
private let stageIcons: [String: NessieIconName] = [
  "archive": .archive, "bolt": .zap, "briefcase": .briefcase, "check": .check, "circle-check": .checkCircle,
  "clock": .clock, "flag": .flag, "handshake": .handshake, "heart": .heart, "seedling": .sprout,
  "star": .star, "tag": .pricing, "trophy": .trophy, "user": .person, "users": .users
]

/// A lifecycle stage as the web's `LifecycleStageMark` draws it: a shipped sales stage's face, else the icon
/// its team gave it.
func clientsStage(key: String, mark: String = "", icon: String = "", color: String = "") -> NessieStage {
  NessieStage(
    face: stageFaces[mark], icon: stageIcons[icon] ?? .lifecycleStage, color: color.isEmpty ? nil : color,
    tone: lifecycleStageTone(key))
}

/// A stage as the server sends it: an outbox stage by its `key`, a CRM field option by its `value`.
func clientsStage(_ item: ChatValue) -> NessieStage {
  let key = item["key"].text
  return clientsStage(
    key: key.isEmpty ? item["value"].text : key, mark: item["mark"].text, icon: item["icon"].text,
    color: item["color"].text)
}

struct ClientsStageOption: Identifiable {
  let value: String
  let name: String
  let stage: NessieStage
  var id: String { value }
}

/// Picks a stage, or a stage's mark: the row shows the chosen one, the sheet lists each beside its name.
struct ClientsStageMarkPicker: View {
  let title: String
  let value: String
  let options: [ClientsStageOption]
  let onPick: (String) -> Void

  var body: some View {
    LeadingPicker(
      title: title, value: value,
      options: options.map { LeadingOption(value: $0.value, name: $0.name, leading: .stage($0.stage)) },
      onPick: onPick)
  }
}
