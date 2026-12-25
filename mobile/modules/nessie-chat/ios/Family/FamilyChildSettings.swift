import NessieUI
import SwiftUI

private func familySupervisionText(_ key: String, _ values: [String: String] = [:]) -> String {
  familyHomeText("shell.supervision." + key, values)
}

private let familyAlertKinds = ["safety", "distress", "guidance", "rule_workaround"]

/// The child's own settings: whether they are a child and their age, and which alerts the reading
/// parent gets.
struct FamilyChildSettings: View {
  let api: ChatAPI
  let child: FamilyMember
  let changed: () -> Void

  private struct Loaded {
    var supervised: Bool
    var ageBand: String
    let refusal: String
    /// The alert kinds this parent chose; nil when the reader is not one of the family's admins.
    var kinds: Set<String>?
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var saving = false
  @State private var problem: String?
  @State private var alertProblem: String?
  @State private var revision = 0

  private var path: String { FamilyParentsAPI.person(child.userID) + "/supervision" }

  var body: some View {
    NessieLoadState(phase, retry: { revision += 1 }, content: { value in
      if let problem { FamilyRefusalLine(text: problem) }
      supervision(value)
      if let kinds = value.kinds { alerts(kinds, value) }
    })
    .task(id: revision) { await load() }
  }

  @ViewBuilder private func supervision(_ value: Loaded) -> some View {
    NessieSection(familySupervisionText("title")) {
      NessieSwitchRow(
        familySupervisionText("switch"),
        detail: familySupervisionText("description", ["name": child.name]),
        isOn: Binding(
          get: { value.supervised },
          set: { isOn in save(isOn, isOn ? value.ageBand : "", from: value) }))
      .disabled(saving || !value.refusal.isEmpty)
    }
    if !value.refusal.isEmpty {
      NessieNotice(familySupervisionText("refusal." + value.refusal, ["name": child.name]))
        .nessiePageMargin()
    } else if value.supervised {
      NessieFormField(familySupervisionText("ageBand"), help: familySupervisionText("ageBandHint")) {
        NessieSelect(
          familySupervisionText("ageBand"),
          selection: Binding(
            get: { value.ageBand },
            set: { band in if band != value.ageBand { save(true, band, from: value) } }),
          options: [NessieOption("", familySupervisionText("ageBandNone"))]
            + familyAgeBands.map { NessieOption($0, familyAgeBandName($0)) })
        .disabled(saving)
      }
      .nessiePageMargin()
    }
  }

  private func alerts(_ chosen: Set<String>, _ value: Loaded) -> some View {
    VStack(spacing: NessieSpace.s8) {
      NessieNotice(
        familySupervisionText("alertKinds.description"), title: familySupervisionText("alertKinds.title")
      )
      .nessiePageMargin()
      if let alertProblem { FamilyRefusalLine(text: alertProblem) }
      NessieSection {
        ForEach(familyAlertKinds, id: \.self) { kind in
          // Safety is always on.
          NessieChoiceRow(
            familySupervisionText("alertKinds.kinds." + kind + ".label"),
            detail: familySupervisionText("alertKinds.kinds." + kind + ".description"),
            kind: .multiple, isSelected: chosen.contains(kind)
          ) { if kind != "safety" { toggle(kind, value) } }
        }
      }
    }
  }

  @MainActor private func load() async {
    do {
      let mark = try await api.get(path, forceNetwork: true)
      let account = try await api.get("/api/auth/me", forceNetwork: true)
      let admin = account["user"]["roleIds"].items.contains { $0.text == "owner" || $0.text == "admin" }
      let stored = account["user"]["preferences"]["supervisorAlertKinds"]
      // The server's own defaults for somebody who never chose.
      let kinds = stored == .null ? ["safety", "distress", "guidance"] : stored.items.map(\.text) + ["safety"]
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(
        supervised: mark["supervised"].yes, ageBand: mark["ageBand"].text, refusal: mark["refusal"].text,
        kinds: admin ? Set(kinds) : nil))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !DocsAPI.withdrawn(error) { return }
      phase = .failed(familySupervisionText("loadFailed"))
    }
  }

  private func save(_ supervised: Bool, _ ageBand: String, from: Loaded) {
    guard !saving else { return }
    var next = from
    next.supervised = supervised
    next.ageBand = ageBand
    phase = .loaded(next)
    saving = true
    problem = nil
    Task { @MainActor in
      defer { saving = false }
      do {
        try await api.get(
          path, "PUT", ["supervised": supervised, "ageBand": ageBand.isEmpty ? NSNull() : ageBand as Any])
        guard api.isActive else { return }
        changed()
      } catch {
        guard api.isActive else { return }
        phase = .loaded(from)
        problem = familyRefusalText(error, familySupervisionText("saveFailed"))
      }
    }
  }

  private func toggle(_ kind: String, _ value: Loaded) {
    guard !saving, var kinds = value.kinds else { return }
    if kinds.contains(kind) { kinds.remove(kind) } else { kinds.insert(kind) }
    var next = value
    next.kinds = kinds
    phase = .loaded(next)
    saving = true
    alertProblem = nil
    Task { @MainActor in
      defer { saving = false }
      do {
        try await api.get(
          "/api/auth/me/preferences", "PATCH",
          ["supervisorAlertKinds": familyAlertKinds.filter(kinds.contains)])
      } catch {
        guard api.isActive else { return }
        phase = .loaded(value)
        alertProblem = familyRefusalText(error, familySupervisionText("saveFailed"))
      }
    }
  }
}
