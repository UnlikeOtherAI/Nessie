import NessieUI
import SwiftUI

/// The organisation's plan. Changing it is a purchase, so here it can only be cancelled.
struct OrgPlan: View {
  let session: AdminSession
  let offer: ChatValue
  let reload: () -> Void
  @StateObject private var action = OrgAction()
  @State private var preview: ChatValue?

  var body: some View {
    let monthly = offer["plan"]["monthly_subscription"]
    let status = offer["subscription"]["display_status"].text
    let terms = ["monthly": monthly["display"].text]
    NessieSection(adminText("billing.statement.yourPlan")) {
      NessieListRow(
        offer["plan"]["display_name"].text,
        subtitle: monthly["amount_role"].text == "per_seat_unit"
          ? adminText("billing.statement.planTermsPerSeat", terms) : adminText("billing.statement.planTerms", terms),
        meta: status.isEmpty ? adminText("billing.statement.notSubscribed") : status, leading: .icon(.pricing),
        subtitleLines: 4)
    }
    .nessieSheet(preview?["title"].text ?? "", isPresented: .orgPresent($preview), size: .large) {
      if let preview {
        OrgPlanCancellation(session: session, preview: preview, reload: reload) { self.preview = nil }
      }
    }
    ForEach(offer["actions"].items.filter { $0.id == "cancel" }, id: \.id) { cancel in
      OrgButton(
        title: cancel["label"].text, destructive: true, loading: action.busy, disabled: !cancel["enabled"].yes
      ) { ask(cancel) }
      if !cancel["enabled"].yes, !cancel["disabled_reason"].text.isEmpty { OrgNote(cancel["disabled_reason"].text) }
    }
    OrgProblem(action: action)
  }

  private func ask(_ cancel: ChatValue) {
    action.run(
      message: {
        if OrgBillings.isStale($0 as? ChatFailure) { reload() }
        return OrgBillings.message(session, $0)
      }
    ) {
      preview = try await session.post(OrgBillings.path("/cancellation/preview"), OrgBillings.context(cancel))
    }
  }
}

/// What cancelling ends, and the choice where there is one.
private struct OrgPlanCancellation: View {
  let session: AdminSession
  let preview: ChatValue
  let reload: () -> Void
  let close: () -> Void
  @StateObject private var action = OrgAction()
  @State private var selection: String
  @State private var done: ChatValue?

  init(session: AdminSession, preview: ChatValue, reload: @escaping () -> Void, close: @escaping () -> Void) {
    self.session = session
    self.preview = preview
    self.reload = reload
    self.close = close
    _selection = State(initialValue: preview["confirm_action"]["default_selection"].text)
  }

  var body: some View {
    if let done {
      NessieNotice(done["message"].text, title: done["title"].text, tone: .success).nessiePageMargin()
      services(done["cancelled_services"].items, title: nil) {
        let day = $0["effective_at"].text
        return day.isEmpty ? nil : adminText("billing.cancellation.effective", ["date": OrgFormat.day(day)])
      }
      indirect(done)
      OrgButton(title: adminText("billing.cancellation.close"), primary: true) { finish() }
    } else {
      OrgNote(preview["message"].text, tone: .warning)
      choices
      services(
        preview["direct_services"].items, title: adminText("billing.cancellation.directSubscriptions")
      ) { OrgWords.adminPlural("billing.cancellation.directUsers", $0["direct_user_count"].count) }
      indirect(preview)
      OrgProblem(action: action)
      OrgButton(title: adminText("billing.cancellation.keepSubscription"), disabled: action.busy, run: close)
      OrgButton(
        title: action.busy
          ? adminText("billing.cancellation.confirming") : preview["confirm_action"]["label"].text,
        destructive: true, loading: action.busy,
        disabled: preview["confirm_action"]["selection_required"].yes && selection.isEmpty, run: confirm)
    }
  }

  @ViewBuilder private var choices: some View {
    let choices = preview["choices"].items
    if !choices.isEmpty {
      NessieSection(adminText("billing.cancellation.chooseWhatToCancel")) {
        ForEach(choices, id: \.id) { choice in
          NessieChoiceRow(
            choice["label"].text, detail: choice["description"].text, isSelected: selection == choice.id
          ) { selection = choice.id }
        }
      }
      .disabled(action.busy)
    }
  }

  private func indirect(_ answer: ChatValue) -> some View {
    services(answer["indirect_services"].items, title: adminText("billing.cancellation.indirectServices")) {
      $0["impact"].text
    }
  }

  @ViewBuilder private func services(
    _ services: [ChatValue], title: String?, detail: @escaping (ChatValue) -> String?
  ) -> some View {
    if !services.isEmpty {
      NessieSection(title) {
        ForEach(services, id: \.self) { service in
          NessieListRow(service["display_name"].text, subtitle: detail(service), subtitleLines: 6)
        }
      }
    }
  }

  private func confirm() {
    let chosen: Any = selection.isEmpty ? NSNull() : selection
    action.run(message: { OrgBillings.message(session, $0) }) {
      done = try await session.post(
        OrgBillings.path("/cancellation/confirm"),
        [
          "preview_token": preview["preview_token"].text, "selection": chosen,
          "idempotency_key": preview["confirm_action"]["idempotency_key"].text,
        ])
    }
  }

  private func finish() {
    close()
    reload()
  }
}

/// The subscriptions and add-ons this organisation already has, which can only be cancelled here.
struct OrgAddons: View {
  let session: AdminSession
  let scope: ChatValue
  let reload: () -> Void
  @StateObject private var action = OrgAction()
  @State private var preview: ChatValue?

  private var path: String {
    let revision = scope["revision"].orgNumber.map { String(Int($0)) } ?? ""
    let query = [
      "billing_epoch": scope["epoch"].text, "billing_mode": scope["mode"].text,
      "billing_organisation_id": scope["organisation_id"].text, "billing_revision": revision,
    ]
    return OrgBillings.path(
      "/recurring-addons?" + query.sorted { $0.key < $1.key }.map { $0.key + "=" + orgQuery($0.value) }
        .joined(separator: "&"))
  }

  var body: some View {
    OrgLoaded(
      session: session, path: path, failure: adminText("billing.addons.unavailable"),
      refusal: {
        // The bill moved on between the two reads: the new one names the new options.
        if OrgBillings.isStale($0) { reload() }
        return nil
      }
    ) { answer, again in
      let data = answer["data"]
      let offers = data["offers"].items.filter { $0["subscription"] != .null }
      if !offers.isEmpty {
        section(data, offers)
          .nessieSheet(preview?["title"].text ?? "", isPresented: .orgPresent($preview), size: .large) {
            if let preview {
              OrgAddonCancellation(session: session, preview: preview) { ended in
                self.preview = nil
                if ended {
                  again()
                  reload()
                }
              }
            }
          }
      }
      if preview == nil { OrgProblem(action: action) }
    }
  }

  private func section(_ data: ChatValue, _ offers: [ChatValue]) -> some View {
    let team = data["subject"]["team_id"].text
    let label = session.viewer.raw["uoaTeams"].items.first { !team.isEmpty && $0["teamId"].text == team }?["label"].text
    return NessieSection(
      label.map { adminText("billing.addons.forTeam", ["name": $0]) } ?? adminText("billing.addons.title"),
      footer: data["description"].text
    ) {
      ForEach(offers, id: \.id) { offer in
        NessieListRow(
          offer["name"].text,
          subtitle: ([
            offer["description"].text, offer["entitlement"]["display_status"].text,
            offer["entitlement"]["description"].text,
          ] + offer["benefits"].items.map(\.text)).filter { !$0.isEmpty }.joined(separator: "\n"),
          meta: offer["monthly_price"]["display"].text, subtitleLines: 20)
        if data["viewer"]["role"].text == "billing_manager" {
          ForEach(offer["actions"].items.filter { $0.id == "cancel" }, id: \.id) { cancel in
            NessieListRow(
              cancel["label"].text,
              subtitle: cancel["enabled"].yes || cancel["disabled_reason"].text.isEmpty
                ? nil : cancel["disabled_reason"].text,
              destructive: true, subtitleLines: 4
            ) { ask(cancel) }
            .disabled(!cancel["enabled"].yes || action.busy)
          }
        }
      }
    }
  }

  private func ask(_ cancel: ChatValue) {
    let id = orgQuery(cancel["request"]["body"]["subscription_id"].text)
    action.run(
      message: {
        if OrgBillings.isStale($0 as? ChatFailure) { reload() }
        return OrgBillings.message(session, $0)
      }
    ) {
      preview = try await session.post(
        OrgBillings.path("/recurring-addons/subscriptions/\(id)/cancellation/preview"), OrgBillings.context(cancel))
    }
  }
}

private struct OrgAddonCancellation: View {
  let session: AdminSession
  let preview: ChatValue
  /// Closes, saying whether the add-on was cancelled.
  let close: (Bool) -> Void
  @StateObject private var action = OrgAction()
  @State private var done: ChatValue?

  var body: some View {
    if let done {
      NessieNotice(done["description"].text, title: done["title"].text, tone: .success).nessiePageMargin()
      OrgButton(title: adminText("billing.addons.close"), primary: true) { close(true) }
    } else {
      let subscription = preview["subscription"]
      let ends = subscription["cancellation_effective_at"].text
      OrgNote(preview["description"].text, tone: .warning)
      NessieSection {
        NessieValueRow(adminText("billing.addons.offer"), value: subscription["offer_name"].text)
        NessieValueRow(adminText("billing.addons.status"), value: subscription["display_status"].text)
        NessieValueRow(
          adminText("billing.addons.ends"),
          value: ends.isEmpty ? adminText("billing.addons.periodBoundary") : OrgFormat.moment(ends))
      }
      OrgProblem(action: action)
      OrgButton(title: adminText("billing.addons.keep"), disabled: action.busy) { close(false) }
      OrgButton(
        title: action.busy
          ? adminText("billing.addons.confirming") : adminText("billing.addons.confirmCancellation"),
        destructive: true, loading: action.busy, run: confirm)
    }
  }

  private func confirm() {
    action.run(message: { OrgBillings.message(session, $0) }) {
      done = try await session.post(
        OrgBillings.path("/recurring-addons/cancellation/confirm"),
        [
          "choice": "cancel_addon", "idempotency_key": preview["idempotency_key"].text,
          "preview_token": preview["preview_token"].text,
        ])
    }
  }
}
