import NessieUI
import SwiftUI

private let templateSetupSteps = [
  "project_channel", "clients_role", "research", "client_records_connected", "client_records"
]

/// What is edited on the Listing and After they add it tabs, taken from the working copy when the tab opens.
struct TemplateOfferDraft: Equatable {
  var teamInterface: String
  var offeredTo: String
  var summary: String
  var purpose: String
  var minimumAge: String
  var setup: Set<String>
  var install: String
  var afterImport: String

  init(_ draft: ChatValue) {
    teamInterface = draft["interface"].text
    offeredTo = draft["offeredTo"].text
    summary = draft["summary"].text
    purpose = draft["purpose"].text
    let age = draft["minimumAge"]
    minimumAge = age == .null ? "" : String(age.count)
    setup = Set(draft["setupSteps"].items.map(\.text))
    install = draft["install"].text
    afterImport = draft["afterImport"].text
  }

  func notes(_ draft: ChatValue) -> [String: Any] {
    var next = draft.foundation as? [String: Any] ?? [:]
    // An emptied note is an absent one: a package with neither opens no first conversation.
    for (key, value) in [("install", install), ("afterImport", afterImport)] {
      let text = StoreText.trimmed(value)
      if text.isEmpty {
        next.removeValue(forKey: key)
      } else {
        next[key] = text
      }
    }
    return next
  }

  func listing(_ draft: ChatValue) -> [String: Any] {
    let store = draft["placement"].text == "store"
    var next = draft.foundation as? [String: Any] ?? [:]
    next["interface"] = teamInterface
    next["offeredTo"] = offeredTo
    next["summary"] = StoreText.trimmed(summary)
    if store {
      next["minimumAge"] = Int(StoreText.trimmed(minimumAge)).map { $0 as Any } ?? NSNull()
    }
    next.removeValue(forKey: "purpose")
    next.removeValue(forKey: "setupSteps")
    if store {
      let chosen = templateSetupSteps.filter { setup.contains($0) }
      if !chosen.isEmpty { next["setupSteps"] = chosen }
    } else {
      next["purpose"] = StoreText.trimmed(purpose)
    }
    return next
  }
}

/// The Listing and After they add it tabs.
struct TemplateOfferForm: View {
  let session: AdminSession
  let detail: ChatValue
  let tab: String
  let saved: Bool
  let onSaved: (ChatValue) -> Void
  @State private var form: TemplateOfferDraft
  @State private var errors: [String: String] = [:]
  @State private var problem: String?
  @State private var busy = false

  init(session: AdminSession, detail: ChatValue, tab: String, saved: Bool, onSaved: @escaping (ChatValue) -> Void) {
    self.session = session
    self.detail = detail
    self.tab = tab
    self.saved = saved
    self.onSaved = onSaved
    _form = State(initialValue: TemplateOfferDraft(detail["draft"]))
  }

  private var draft: ChatValue { detail["draft"] }
  private var store: Bool { draft["placement"].text == "store" }

  var body: some View {
    if tab == "after" {
      StoreNote(adminText("agentStore.templates.notes.description"))
      StoreBlock {
        area("install", text: $form.install)
        area("afterImport", text: $form.afterImport)
      }
      .disabled(busy)
    } else {
      StoreNote(adminText("agentStore.templates.listing.description." + draft["placement"].text))
      StoreBlock { listingFields }
      if store { setupSteps }
    }
    StoreBlock {
      if saved && !busy && problem == nil && form == TemplateOfferDraft(draft) {
        NessieNotice(adminText("agentStore.templates.saved"), tone: .success) {}
      }
      if let problem { NessieNotice(problem, tone: .danger) {} }
      NessieButton(
        busy ? adminText("agentStore.templates.saving") : adminText("agentStore.templates.save"), variant: .primary,
        fullWidth: true, isLoading: busy
      ) {
        Task { await submit() }
      }
      .disabled(busy || (tab == "after" && unchanged()))
    }
  }

  private func area(_ id: String, text: Binding<String>) -> some View {
    NessieFormField(
      adminText("agentStore.templates.notes." + id), help: adminText("agentStore.templates.notes." + id + "Help")
    ) {
      NessieTextArea("", text: text, minLines: 4, maxLines: 14)
    }
  }

  @ViewBuilder private var listingFields: some View {
    NessieFormField(
      adminText("agentStore.templates.listing.summary"), isRequired: true,
      help: adminText("agentStore.templates.listing.summaryHelp"), error: errors["summary"]
    ) {
      NessieTextArea("", text: $form.summary, minLines: 2, maxLines: 6, hasError: errors["summary"] != nil)
    }
    if store {
      storeFields
    } else {
      NessieFormField(
        adminText("agentStore.templates.listing.purpose"), isRequired: true,
        help: adminText("agentStore.templates.listing.purposeHelp"), error: errors["purpose"]
      ) {
        NessieTextArea("", text: $form.purpose, minLines: 3, maxLines: 10, hasError: errors["purpose"] != nil)
      }
    }
  }

  @ViewBuilder private var storeFields: some View {
    NessieFormField(adminText("agentStore.templates.listing.interface")) {
      NessieSelect(
        adminText("agentStore.templates.listing.interface"), selection: $form.teamInterface,
        options: [
          NessieOption("work", adminText("agentStore.templates.listing.interfaceWork")),
          NessieOption("family", adminText("agentStore.templates.listing.interfaceFamily"))
        ])
    }
    NessieFormField(
      adminText("agentStore.templates.listing.offeredTo"),
      help: adminText("agentStore.templates.listing.offeredToHelp")
    ) {
      NessieSelect(
        adminText("agentStore.templates.listing.offeredTo"), selection: $form.offeredTo,
        options: ["everyone", "adults", "supervised"].map {
          NessieOption($0, adminText("agentStore.templates.listing.offered." + $0))
        })
    }
    NessieFormField(
      adminText("agentStore.templates.listing.minimumAge"),
      help: adminText("agentStore.templates.listing.minimumAgeHelp"), error: errors["minimumAge"]
    ) {
      NessieTextField("", text: $form.minimumAge, hasError: errors["minimumAge"] != nil)
        .keyboardType(.numberPad)
    }
  }

  private var setupSteps: some View {
    NessieSection(
      adminText("agentStore.templates.listing.setup"),
      footer: adminText("agentStore.templates.listing.setupHelp")
    ) {
      ForEach(templateSetupSteps, id: \.self) { step in
        NessieSwitchRow(
          adminText("agentStore.templates.listing.steps." + step),
          isOn: Binding(
            get: { form.setup.contains(step) },
            set: { chosen in
              if chosen {
                form.setup.insert(step)
              } else {
                form.setup.remove(step)
              }
            }))
      }
    }
  }

  private func invalid() -> [String: String] {
    guard tab == "listing" else { return [:] }
    var errors: [String: String] = [:]
    let required = adminText("agentStore.templates.required")
    if StoreText.trimmed(form.summary).isEmpty { errors["summary"] = required }
    if !store && StoreText.trimmed(form.purpose).isEmpty { errors["purpose"] = required }
    let age = StoreText.trimmed(form.minimumAge)
    if store && !age.isEmpty && !(1...120).contains(Int(age) ?? 0) {
      errors["minimumAge"] = adminText("agentStore.templates.listing.ageInvalid")
    }
    return errors
  }

  private func unchanged() -> Bool {
    let now = TemplateOfferDraft(draft)
    return StoreText.trimmed(form.install) == now.install && StoreText.trimmed(form.afterImport) == now.afterImport
  }

  @MainActor private func submit() async {
    problem = nil
    errors = invalid()
    guard errors.isEmpty, !busy, !(tab == "after" && unchanged()) else { return }
    busy = true
    defer { busy = false }
    let next = tab == "after" ? form.notes(draft) : form.listing(draft)
    do {
      let answer = try await session.put(
        StoreText.templates + "/" + adminSegment(detail["key"].text),
        ["package": next, "revision": detail["revision"].count])
      onSaved(answer)
    } catch {
      problem = TemplatePackage.problems(error, adminText("agentStore.templates.saveFailed"))
    }
  }
}
