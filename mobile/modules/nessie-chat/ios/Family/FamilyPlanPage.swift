import NessieUI
import SwiftUI

/// `/family/parents/plan` — plan and payment. This app takes no payments (App Store rule 3.1.1):
/// it shows the plan, the bill and the credits, and can cancel, and it never offers to buy.
struct FamilyPlanPage: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @Environment(\.scenePhase) private var scenePhase
  @StateObject private var store: FamilyPlanStore

  init(api: ChatAPI, navigate: @escaping (String) -> Void) {
    self.api = api
    self.navigate = navigate
    _store = StateObject(wrappedValue: FamilyPlanStore(api: api))
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await store.load() }, content: {
      Text(familyText("parents.plan.subtitle")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      NessieLoadState(store.capability, skeleton: .detail, retry: reload, content: { manages in
        if manages {
          FamilyPlanOverview(store: store, navigate: navigate)
          Text(familyText("parents.plan.parentsOnly")).nessieText(.footnote, .inkMuted).nessiePageMargin()
        } else {
          NessieNotice(familyText("parents.plan.managerOnly")).nessiePageMargin()
          FamilyFundingRequest(api: api)
        }
      })
    })
    .navigationTitle(familyText("parents.plan.title"))
    .task { await store.load() }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { reload() }
    }
  }

  private func reload() { Task { await store.load() } }
}

/// What belongs together under one heading, as one row of its section: a figure, its notes, its buttons.
struct FamilyPlanFacts<Content: View>: View {
  @ViewBuilder var content: Content

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) { content }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.bottom, NessieSpace.s12)
      .nessiePageMargin()
  }
}

/// One muted line. The billing service leaves out what it has nothing to say about.
struct FamilyPlanLine: View {
  private let text: String

  init(_ text: String) { self.text = text }

  var body: some View {
    if !text.isEmpty { Text(text).nessieText(.footnote, .inkMuted) }
  }
}

/// A parent who does not look after payments asks the one who does. The service picks who is told.
private struct FamilyFundingRequest: View {
  let api: ChatAPI
  @State private var busy = false
  @State private var delivered = false
  @State private var problem: String?

  var body: some View {
    if delivered {
      NessieNotice(familyBillingText("credits.fundingRequestDelivered"), tone: .success).nessiePageMargin()
    } else {
      NessieButton(
        familyBillingText(busy ? "credits.fundingRequestSending" : "credits.askForCredits"),
        variant: .primary, isLoading: busy
      ) { Task { await send() } }
      .nessiePageMargin()
    }
    if let problem { FamilyRefusalLine(text: problem) }
  }

  @MainActor private func send() async {
    guard !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      let answer = try await api.get(FamilyPlanAPI.localised("/credits/funding-request"), "POST", [:])
      guard api.isActive else { return }
      delivered = answer["delivered"].yes
      if !delivered { problem = familyBillingText("credits.fundingRequestNotDelivered") }
    } catch {
      guard api.isActive else { return }
      problem = familyBillingError(error)
    }
  }
}
