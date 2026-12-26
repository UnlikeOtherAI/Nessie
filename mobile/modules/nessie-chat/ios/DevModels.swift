import NessieUI
import SwiftUI

/// The team's table of which model does which work, with what the computers really offer.
struct DevModels: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @State private var revision = 0
  @State private var draft: ChatValue?
  /// The view the last save answered with, newer than the read until that catches up.
  @State private var saved: ChatValue?
  /// The server's rows the draft was started from: the base of a 409 rebase.
  @State private var baseRows: [ChatValue] = []
  /// The server's view carried by a 409, with the person's edits still to re-apply or drop.
  @State private var conflict: ChatValue?
  @State private var dropped: [ChatValue] = []
  @State private var upgradeHidden = false
  @State private var toast: NessieToast?
  @State private var saving = false
  @State private var resetting = false
  @State private var removeCustom = false
  @State private var failed = false
  @State private var previewText = ""
  private let path = devRoot + "/model-preferences"

  var body: some View {
    ThemedList {
      DevRead(api: api, path: path, loadingKey: "work.loading", errorKey: "modelPreferences.loadError",
              revision: revision, every: { _ in nil }, content: { data in
        let server = saved.map { $0["revision"].count > data["revision"].count ? $0 : data } ?? data
        let current = draft ?? server
        DevNote(text: devText("modelPreferences.lead")
          + (server["canEdit"].yes ? "" : " " + devText("modelPreferences.readOnlyLead")))
        if server["corrupt"].yes {
          corrupt(server)
          DevModelCatalog(view: server, canAdd: false, navigate: navigate) { _ in }
        } else {
          table(server, current)
        }
      })
    }
    .navigationTitle(devText("modelPreferences.title")).refreshable { revision += 1 }
    .nessieToast($toast)
  }

  @ViewBuilder private func table(_ server: ChatValue, _ current: ChatValue) -> some View {
    let rows = current["rows"].items
    let models = server["availableModels"].items
    let editable = server["canEdit"].yes && !saving
    let hint = DevModelPreferences.reviewHint(rows, models)
    notices(server, current)
    DevModelCatalog(view: server, canAdd: editable, navigate: navigate) { model in
      let efforts = DevModelPreferences.efforts(.null, for: model["efforts"].items.map(\.text))
      var row = emptyRow().devReplacing(["modelSlug": model["slug"]])
      row = row.devReplacing(efforts)
      change(server, current, rows + [row])
    }
    ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
      DevModelRow(
        row: row, index: index, count: rows.count, models: models, editable: editable,
        noComputers: server["connectedComputers"].count < 1 && models.isEmpty,
        hint: hint?.after == row.id ? hint?.text : nil,
        replace: { next in change(server, current, rows.map { $0.id == row.id ? next : $0 }) },
        move: { delta in
          var next = rows
          next.swapAt(index, index + delta)
          change(server, current, next)
        },
        duplicate: {
          var copy = row.devReplacing(["id": .string(UUID().uuidString.lowercased())])
          if copy["presetKey"] != .null { copy = copy.devReplacing(["presetKey": .null, "presetVersion": .null]) }
          var next = rows
          next.insert(copy, at: index + 1)
          change(server, current, next)
        },
        restore: {
          change(server, current, rows.map { $0.id == row.id ? DevModelPreferences.reset($0) : $0 })
          offerUndo(devText("modelPreferences.toast.rowReset"), server, rows)
        },
        delete: {
          change(server, current, rows.filter { $0.id != row.id })
          offerUndo(devText("modelPreferences.toast.deleted",
                            ["name": DevModelPreferences.name(row, models)]), server, rows)
        })
    }
    if editable { actions(server, current) }
    preview(rows)
  }

  @ViewBuilder private func notices(_ server: ChatValue, _ current: ChatValue) -> some View {
    if failed {
      NessieNotice(devText("common.autosave.failed"), tone: .danger)
      NessieButton(devText("common.autosave.retry")) { save(current) }
    }
    if let conflict {
      Section {
        NessieNotice(devText("modelPreferences.save.conflict") + " — "
          + devText("modelPreferences.save.conflictBody"), tone: .warning)
        NessieButton(devText("modelPreferences.save.reapply")) { reapply(server, conflict) }
        NessieButton(devText("modelPreferences.save.discard")) {
          self.conflict = nil
          draft = nil
          revision += 1
        }
      }
    }
    let upgrade = server["upgradeNotice"]
    if upgrade != .null && !upgradeHidden {
      Section {
        NessieNotice(devCount("modelPreferences.upgradeNotice.title", upgrade["upgradedKeys"].items.count)
          .replacingOccurrences(of: "{{version}}", with: String(upgrade["toVersion"].count))
          + " " + devText("modelPreferences.upgradeNotice.body"))
        NessieButton(devText("modelPreferences.actions.dismiss"), variant: .plain, size: .compact) {
          upgradeHidden = true
          if server["canEdit"].yes { put(server, ["dismissUpgradeNotice": true]) }
        }
      }
    }
    if !dropped.isEmpty { droppedRows(server["availableModels"].items) }
  }

  private func droppedRows(_ models: [ChatValue]) -> some View {
    Section {
      NessieNotice(devCount("modelPreferences.resetDroppedNotice.title", dropped.count) + " "
        + devText("modelPreferences.resetDroppedNotice.body"), tone: .warning)
      ForEach(dropped, id: \.self) { item in
        let model = DevModelPreferences.name(item, models)
        let type = DevModelPreferences.workType(item)
        DevNote(text: devText("modelPreferences.resetDroppedNotice.item", [
          "model": model.isEmpty ? devText("modelPreferences.resetDroppedNotice.unnamedModel") : model,
          "workType": type.isEmpty ? devText("modelPreferences.resetDroppedNotice.unnamedWorkType") : type,
          "reason": devWord("modelPreferences.resetDroppedNotice.reasons", item["reasonCode"].text)
        ]))
      }
      NessieButton(devText("modelPreferences.actions.dismiss"), variant: .plain, size: .compact) { dropped = [] }
    }
  }

  /// A stored table that fails validation is never shown as if it were the team's; only a reset recovers it.
  private func corrupt(_ server: ChatValue) -> some View {
    Section {
      NessieNotice(devText("modelPreferences.corrupt.title") + ". "
        + devText(server["canEdit"].yes ? "modelPreferences.corrupt.body" : "modelPreferences.corrupt.readOnlyBody"),
        tone: .danger)
      if failed { NessieNotice(devText("common.autosave.failed"), tone: .danger) }
      if server["canEdit"].yes {
        NessieButton(devText(saving ? "modelPreferences.corrupt.resetting" : "modelPreferences.corrupt.resetAction"),
                     isLoading: saving) {
          put(server, ["resetToDefaults": ["removeCustomRows": true]])
        }
      }
    }
  }

  @ViewBuilder private func actions(_ server: ChatValue, _ current: ChatValue) -> some View {
    let rows = current["rows"].items
    NessieButton(devText("modelPreferences.actions.addRow")) { change(server, current, rows + [emptyRow()]) }
    if draft != nil {
      NessieButton(devText("common.save"), isLoading: saving) { save(current) }
      NessieButton(devText("common.cancel"), variant: .plain) {
        draft = nil
        failed = false
      }
    }
    if resetting {
      resetForm(server, rows)
    } else {
      NessieButton(devText("modelPreferences.actions.resetDefaults"), variant: .plain) {
        removeCustom = false
        resetting = true
      }
    }
  }

  private func resetForm(_ server: ChatValue, _ rows: [ChatValue]) -> some View {
    let custom = rows.filter { $0["presetKey"] == .null }.count
    return Section {
      DevNote(text: devText("modelPreferences.resetDialog.body", [
        "count": String(DevModelPreferences.presets.count), "version": String(server["defaultsVersion"].count)
      ]))
      if custom >= 1 {
        NessieChoiceRow(devCount("modelPreferences.resetDialog.removeCustom", custom), kind: .multiple,
                        isSelected: removeCustom) { removeCustom.toggle() }
      }
      NessieButton(devText("modelPreferences.resetDialog.confirm"), destructive: true) {
        resetting = false
        put(server, ["resetToDefaults": ["removeCustomRows": removeCustom]]) {
          offerUndo(devText("modelPreferences.toast.resetDefaults"), nil, rows)
        }
      }
      NessieButton(devText("modelPreferences.resetDialog.cancel"), variant: .plain) { resetting = false }
    } header: { Text(devText("modelPreferences.resetDialog.title")) }
  }

  private func preview(_ rows: [ChatValue]) -> some View {
    Section(devText("modelPreferences.preview.title")) {
      DevNote(text: devText("modelPreferences.preview.subtitle"))
      // The shared compiler answers through the preview route, shortly after the last change.
      if previewText.isEmpty {
        DevNote(text: devText("modelPreferences.preview.empty"))
      } else {
        NessieButton(devText("modelPreferences.preview.copy"), variant: .plain, size: .compact) {
          UIPasteboard.general.string = previewText
          toast = NessieToast(devText("modelPreferences.preview.copied"))
        }
        Text(previewText).font(.footnote.monospaced()).textSelection(.enabled)
        DevNote(text: devText("modelPreferences.preview.fencedNote"))
      }
    }
    .task(id: rows.map { "\($0.hashValue)" }.joined()) {
      try? await Task.sleep(for: .milliseconds(600))
      guard !Task.isCancelled, api.isActive else { return }
      let result = try? await api.get(path + "/preview", "POST", ["rows": ChatValue.array(rows).devJSON])
      if let result, api.isActive { previewText = result["prompt"].text }
    }
  }

  private func emptyRow() -> ChatValue {
    .object([
      "id": .string(UUID().uuidString.lowercased()), "modelSlug": .string(""), "workTypeCustom": .string(""),
      "presetKey": .null, "presetVersion": .null, "editedFromDefault": .flag(false), "workTypeKey": .null,
      "effort": .null, "maxEffort": .null, "notes": .string("")
    ])
  }

  private func change(_ server: ChatValue, _ current: ChatValue, _ rows: [ChatValue]) {
    if draft == nil { baseRows = server["rows"].items }
    draft = current.devReplacing(["rows": .array(rows)])
  }

  /// Puts the rows back as an unsaved change, on top of whatever the server holds by then.
  private func offerUndo(_ text: String, _ server: ChatValue?, _ before: [ChatValue]) {
    toast = NessieToast(text, actionTitle: devText("modelPreferences.actions.undo")) { [self] in
      guard let view = server ?? saved else { return }
      change(view, draft ?? view, before)
    }
  }

  /// A 409 carries the teammate's newer view; the person's edits rebase onto it by row id and are saved
  /// once more against the newer revision.
  private func reapply(_ server: ChatValue, _ conflict: ChatValue) {
    let serverRows = conflict["rows"].items
    let merged = DevModelPreferences.rebase(base: baseRows.isEmpty ? server["rows"].items : baseRows,
                                            local: (draft ?? server)["rows"].items, server: serverRows)
    let rebased = conflict.devReplacing(["rows": .array(merged)])
    self.conflict = nil
    saved = conflict
    baseRows = serverRows
    draft = rebased
    save(rebased)
  }

  /// Rows still missing a model or a work type stay on screen; only complete ones can be stored.
  private func save(_ value: ChatValue) {
    let rows = value["rows"].items
    let unfinished = rows.filter { !DevModelPreferences.isComplete($0) }
    let complete = ChatValue.array(rows.filter(DevModelPreferences.isComplete))
    put(value, ["rows": complete.devJSON]) {
      if !unfinished.isEmpty, let view = saved {
        draft = view.devReplacing(["rows": .array(view["rows"].items + unfinished)])
      }
    }
  }

  private func put(_ view: ChatValue, _ change: [String: Any], then: @escaping () -> Void = {}) {
    guard !saving else { return }
    var body = change
    body["expectedRevision"] = view["revision"].count
    saving = true
    failed = false
    Task {
      defer { saving = false }
      do {
        let answer = try await api.get(path, "PUT", body)
        saved = answer
        dropped = answer["droppedCustomRows"].items
        if change["dismissUpgradeNotice"] == nil {
          draft = nil
          conflict = nil
        }
        then()
        revision += 1
      } catch let failure as ChatFailure where failure.status == 409 {
        let current = failure.details["current"]
        if current == .null {
          failed = true
        } else if current["corrupt"].yes {
          conflict = nil
          draft = nil
          saved = current
          revision += 1
        } else {
          conflict = current
          revision += 1
        }
      } catch { failed = true }
    }
  }
}
