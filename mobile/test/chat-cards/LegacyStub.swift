// Stand-in for IntegrationLegacyCard.swift when the sources are type-checked with an older Swift toolchain.
struct LegacyIntegrationCard {
  enum Status: String {
    case idle, queued, running, completed, failed, warning
    case needsSetup = "needs_setup"
    var label: String { rawValue }
  }

  let status: Status = .idle
  let title = ""
  let product = ""
  let summary = ""
  let isActivity = false
  let fields: [ChatValue] = []
  let actions: [ChatValue] = []

  init?(_ raw: ChatValue) { return nil }
  func href(_ action: ChatValue) -> String? { nil }
}
