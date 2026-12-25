import NessieUI
import SwiftUI

/// The add-ons the family already has, with cancelling as their one action. An App Store app sells
/// nothing, so there are no offers to take and no heading when there is nothing to show.
struct FamilyPlanAddons: View {
  @ObservedObject var store: FamilyPlanStore
  @State private var preview: ChatValue?
  @State private var confirmation: ChatValue?
  @State private var busy = false
  @State private var problem: String?

  private var api: ChatAPI { store.api }

  var body: some View {
    Group {
      if case .failed(let message) = store.addons {
        NessieSection(familyBillingText("addons.title")) {
          VStack(alignment: .leading, spacing: NessieSpace.s8) {
            Text(message).nessieText(.footnote, .danger)
            NessieButton(familyBillingText("addons.retry")) { Task { await store.load() } }
          }
          .nessiePageMargin()
        }
      } else if case .loaded(let data) = store.addons {
        list(data)
      }
    }
    .nessieSheet(
      confirmation?["title"].text ?? preview?["title"].text ?? familyBillingText("addons.title"),
      isPresented: Binding(get: { preview != nil }, set: { if !$0 { close() } }),
      size: .large, confirm: confirmAction
    ) {
      if let preview { sheet(preview) }
    }
  }

  @ViewBuilder
  private func list(_ data: ChatValue) -> some View {
    let offers = data["offers"].items.filter { $0["subscription"] != .null }
    if !offers.isEmpty {
      let team = api.teams.first { $0.id == data["subject"]["team_id"].text }
      NessieSection(team.map { familyBillingText("addons.forTeam", ["name": $0.label]) }
        ?? familyBillingText("addons.title")) {
        ForEach(offers, id: \.id) { offer in
          row(offer, manages: data["viewer"]["role"].text == "billing_manager")
        }
        if let problem, preview == nil { Text(problem).nessieText(.footnote, .danger).nessiePageMargin() }
      }
    }
  }

  private func row(_ offer: ChatValue, manages: Bool) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieListRow(
        offer["name"].text, subtitle: offer["description"].text,
        meta: offer["monthly_price"]["display"].text, titleLines: 3, subtitleLines: 6)
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        Text(offer["entitlement"]["display_status"].text + " · " + offer["entitlement"]["description"].text)
          .nessieText(.footnote, .inkMuted)
        ForEach(Array(offer["benefits"].items.enumerated()), id: \.offset) { _, benefit in
          Text("• " + benefit.text).nessieText(.footnote, .inkMuted)
        }
        if manages {
          ForEach(offer["actions"].items.filter { $0.id == "cancel" }, id: \.id) { action in
            NessieButton(action["label"].text) { Task { await open(action) } }
              .disabled(!action["enabled"].yes || busy)
          }
        }
      }
      .nessiePageMargin()
    }
  }

  private var confirmAction: NessieSheetAction? {
    guard confirmation == nil, let preview else { return nil }
    return NessieSheetAction(
      familyBillingText(busy ? "addons.confirming" : "addons.confirmCancellation"),
      disabled: busy, isLoading: busy
    ) { Task { await confirm(preview) } }
  }

  private func sheet(_ preview: ChatValue) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      Text(confirmation?["description"].text ?? preview["description"].text)
        .nessieText(.footnote, .inkMuted).nessiePageMargin()
      if confirmation == nil {
        let subscription = preview["subscription"]
        let ends = subscription["cancellation_effective_at"].text
        NessieSection {
          NessieListRow(familyBillingText("addons.offer"), subtitle: subscription["offer_name"].text)
          NessieListRow(familyBillingText("addons.status"), subtitle: subscription["display_status"].text)
          NessieListRow(
            familyBillingText("addons.ends"),
            subtitle: ends.isEmpty ? familyBillingText("addons.periodBoundary") : familyBillingTime(ends))
        }
      }
      if let problem { FamilyRefusalLine(text: problem) }
      NessieButton(familyBillingText(confirmation == nil ? "addons.keep" : "addons.close")) { close() }
        .disabled(busy)
        .nessiePageMargin()
    }
  }

  private func close() {
    guard !busy else { return }
    preview = nil
    confirmation = nil
    problem = nil
  }

  @MainActor private func open(_ action: ChatValue) async {
    guard !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    let subscription = ClientsLink.segment(action["request"]["body"]["subscription_id"].text)
    do {
      let answer = try await api.get(
        FamilyPlanAPI.localised("/recurring-addons/subscriptions/" + subscription + "/cancellation/preview"),
        "POST", FamilyPlanAPI.context(action))
      guard api.isActive else { return }
      preview = answer
    } catch {
      guard api.isActive else { return }
      problem = familyBillingError(error)
      if familyBillingStale(error) { await store.load() }
    }
  }

  @MainActor private func confirm(_ asked: ChatValue) async {
    guard !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      let answer = try await api.get(FamilyPlanAPI.localised("/recurring-addons/cancellation/confirm"), "POST", [
        "choice": "cancel_addon",
        "idempotency_key": asked["idempotency_key"].text,
        "preview_token": asked["preview_token"].text
      ])
      guard api.isActive else { return }
      confirmation = answer
      await store.load()
    } catch {
      guard api.isActive else { return }
      problem = familyBillingError(error)
    }
  }
}
