import NessieFamilyUI
import NessieUI
import SwiftUI

/// For you: what waits on this person and nothing else, so it needs no heading. For a grown-up,
/// two things at once today; that parents set rules for helpers; the setup steps still to do; and
/// each unread alert with its one action. With nothing waiting the card is not there.
struct FamilyForYouCard: View {
  let api: ChatAPI
  @ObservedObject var model: FamilyHomeModel
  let viewer: FamilyViewer
  let limit: Int
  let navigate: (String) -> Void
  let changed: () -> Void

  @State private var all = false
  @State private var refusal: String?

  private var waiting: [ChatValue] {
    if case .loaded(let alerts) = model.alerts { return alerts.filter { $0["readAt"].text.isEmpty } }
    return []
  }

  private var failed: Bool {
    if case .failed = model.alerts { return true }
    return false
  }

  /// What overlaps in what is left of the family's day: a grown-up's to sort out.
  private var clashes: [String] {
    guard viewer.presentation == .grownUp, case .loaded(let day) = model.day, let today = day.days.first
    else { return [] }
    let now = Date()
    return FamilyClashWords.sentences(
      today.entries.filter { $0.end > now }, who: nil, faces: day.faces, child: false)
  }

  var body: some View {
    let waiting = self.waiting
    let clashes = self.clashes
    if failed || model.rulesNotice || model.setupWaiting || !waiting.isEmpty || !clashes.isEmpty || refusal != nil {
      let fixed = (model.setupWaiting ? 1 : 0) + (model.rulesNotice ? 1 : 0)
      let shown = all ? waiting : Array(waiting.prefix(max(1, limit - fixed)))
      VStack(alignment: .leading, spacing: FamSpace.small) {
        ForEach(clashes, id: \.self) { line in
          FamNotice(line, icon: .warning, tone: .alert) {
            FamButton(familyText("home.lists.open"), tone: .strong, isCompact: true) { navigate(FamilyRoute.calendar) }
          }
        }
        if model.rulesNotice {
          FamNotice(familyText("home.rules.line")) {
            FamButton(familyText("home.rules.dismiss"), tone: .strong, isCompact: true) { dismissRules() }
          }
        }
        if model.setupWaiting {
          FamNotice(familyText("home.forYou.setup")) {
            FamButton(familyText("home.forYou.finish"), tone: .strong, isCompact: true) { navigate(FamilyRoute.setup) }
          }
        }
        if failed {
          FamWaiting(failed: familyText("home.card.failed")) { Task { await model.readForYou(api, viewer: viewer) } }
        }
        ForEach(shown, id: \.id) { alert in row(alert) }
        if waiting.count > shown.count {
          FamLink(familyCount("home.forYou.more", waiting.count - shown.count)) { all = true }
            .padding(.top, FamSpace.tight)
        }
        if let refusal { FamilyRefusal(refusal) }
      }
      .accessibilityElement(children: .contain)
      .accessibilityLabel(familyText("home.forYou.title"))
      .accessibilityIdentifier("family.home.forYou")
    }
  }

  private func row(_ alert: ChatValue) -> some View {
    Button { open(alert) } label: { FamNotice(describe(alert), note: when(alert)) { FamChevron() } }
      .buttonStyle(FamPressStyle(radius: FamRadius.field))
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isButton)
  }

  /// A family has jobs, not assigned work: its own words for the two alerts about them.
  private func describe(_ alert: ChatValue) -> String {
    switch alert["kind"].text {
    case "task_assigned":
      let name = alert["actorDisplayName"].text
      return name.isEmpty ? familyText("home.forYou.job") : familyText("home.forYou.jobFrom", ["name": name])
    case "task_due" where !alert["taskId"].text.isEmpty: return familyText("home.forYou.jobDue")
    default: return ChatAlertsView.describe(alert)
    }
  }

  private func when(_ alert: ChatValue) -> String? {
    FamilyDay.instant(alert["createdAt"].text).map {
      $0.formatted(.relative(presentation: .named).locale(chatLocale()))
    }
  }

  private func open(_ alert: ChatValue) {
    refusal = nil
    Task { @MainActor in
      do {
        try await api.get("/api/v1/messaging/alerts/read", "POST", ["ids": [alert.id]])
        guard api.isActive else { return }
        if case .loaded(let alerts) = model.alerts { model.alerts = .loaded(alerts.filter { $0.id != alert.id }) }
        changed()
      } catch {
        guard api.isActive else { return }
        refusal = familyText("home.forYou.readFailed")
      }
    }
    if let work = ChatAlertRoute.destination(alert), let family = FamilyAddresses.family(work) {
      navigate(family)
    }
  }

  private func dismissRules() {
    model.rulesNotice = false
    Task {
      let read = try? await FamilySettings.read(api, ["person.dismissedNotices"])
      let known = (read?["person.dismissedNotices"] ?? .null)["notices"].items.map(\.text)
        .filter { $0 != FamilyHome.rulesNotice }
      let kept = Array((known + [FamilyHome.rulesNotice]).suffix(32))
      try? await FamilySettings.write(api, "person.dismissedNotices", ["notices": kept])
    }
  }
}
