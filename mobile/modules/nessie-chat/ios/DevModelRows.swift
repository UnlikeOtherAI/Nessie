import NessieUI
import SwiftUI

/// One priority of the table: what it is, what is wrong with it, and its fields when the reader may edit.
struct DevModelRow: View {
  let row: ChatValue
  let index: Int
  let count: Int
  let models: [ChatValue]
  let editable: Bool
  let noComputers: Bool
  let hint: String?
  let replace: (ChatValue) -> Void
  let move: (Int) -> Void
  let duplicate: () -> Void
  let restore: () -> Void
  let delete: () -> Void

  private var slug: String { row["modelSlug"].text }
  private var model: ChatValue? { DevModelPreferences.model(row, models) }
  private var shipped: Bool { DevModelPreferences.preset(row)?.slug == slug }

  private var modelBadge: (String, DevTone)? {
    guard !slug.isEmpty else { return nil }
    guard let model else {
      if shipped { return (noComputers ? "notChecked" : "notReported", .muted) }
      return ("customSlug", .warning)
    }
    if noComputers { return ("notChecked", .muted) }
    if !model["online"].yes { return ("offline", .warning) }
    return model["kind"].text == "alias" ? ("alias", .outline) : ("live", .success)
  }

  private var origin: (String, DevTone) {
    if row["presetKey"] == .null { return ("custom", .outline) }
    return row["editedFromDefault"].yes ? ("edited", .accent) : ("default", .muted)
  }

  var body: some View {
    Section {
      let name = DevModelPreferences.name(row, models)
      NessieListRow(
        String(index + 1) + ". " + (name.isEmpty ? devText("modelPreferences.picker.chooseModel") : name),
        subtitle: devDetails(DevModelPreferences.workType(row), editable ? "" : row["notes"].text),
        meta: editable ? nil : effortText, leading: maker(name), subtitleLines: 4)
      HStack {
        if let badge = modelBadge { DevPill(text: devText("modelPreferences.badges." + badge.0), tone: badge.1) }
        DevPill(text: devText("modelPreferences.badges." + origin.0), tone: origin.1)
      }
      notes
      if editable {
        DevModelFields(row: row, models: models, change: replace)
        NessieMenu(sections: [menu]) { Text(devText("modelPreferences.actions.rowMenu")) }
      }
    }
  }

  private func maker(_ name: String) -> NessieRowLeading {
    guard !slug.isEmpty else { return .none }
    if let mark = modelVendorMark(DevModelPreferences.vendor(slug, models), name: name) { return .mark(mark) }
    return .avatar(NessieAvatar(name: name, size: .sm, shape: .tile))
  }

  private var effortText: String {
    let effort = row["effort"].text
    let limit = row["maxEffort"].text
    if effort.isEmpty { return "" }
    return limit.isEmpty ? effort
      : devText("modelPreferences.effort.readonlyRange", ["effort": effort, "max": limit])
  }

  private var menu: [NessieMenuItem] {
    var items: [NessieMenuItem] = []
    let number = ["index": String(index + 1)]
    if index > 0 {
      items.append(NessieMenuItem(id: "up", devText("modelPreferences.reorder.up", number)) { move(-1) })
    }
    if index < count - 1 {
      items.append(NessieMenuItem(id: "down", devText("modelPreferences.reorder.down", number)) { move(1) })
    }
    items.append(NessieMenuItem(id: "copy", devText("modelPreferences.actions.duplicate"), action: duplicate))
    if origin.0 == "edited" && DevModelPreferences.preset(row) != nil {
      items.append(NessieMenuItem(id: "reset", devText("modelPreferences.actions.resetRow"), action: restore))
    }
    items.append(NessieMenuItem(id: "delete", devText("modelPreferences.actions.delete"), action: delete))
    return items
  }

  @ViewBuilder private var notes: some View {
    let name = model?["displayName"].text ?? ""
    if !noComputers, let model, !model["online"].yes {
      NessieNotice(devText("modelPreferences.warnings.modelOffline", ["name": name]), tone: .warning)
    }
    staleNote(name)
    if !slug.isEmpty && model == nil {
      if !shipped {
        NessieNotice(devText("modelPreferences.warnings.customSlug"), tone: .warning)
      } else if !noComputers {
        NessieNotice(devText("modelPreferences.warnings.presetNotReported"))
      }
    }
    if !DevModelPreferences.isComplete(row) {
      let missing = !slug.isEmpty ? "workType" : DevModelPreferences.workType(row).isEmpty ? "both" : "model"
      NessieNotice(devText("modelPreferences.warnings.incomplete." + missing))
    }
    if let hint { NessieNotice(hint, tone: .warning) }
  }

  @ViewBuilder private func staleNote(_ name: String) -> some View {
    let stale = DevModelPreferences.stale(row, models)
    if let model, let first = stale.first {
      let offered = model["efforts"].items.map(\.text)
      let effort = row["effort"].text
      let primary = stale.contains(effort)
      let values = ["name": name, "levels": stale.joined(separator: ", "), "kept": effort]
      NessieNotice(devText("modelPreferences.warnings." + (primary ? "stalePrimary" : "staleEscalation"), values),
                   tone: .warning)
      if editable {
        let fix = !primary ? devText("modelPreferences.warnings.removeLevel", ["level": first])
          : offered.last.map { devText("modelPreferences.warnings.useLevel", ["level": $0]) }
          ?? devText("modelPreferences.warnings.clearEffort")
        NessieButton(fix, variant: .plain, size: .compact) { replace(fixed(offered)) }
      }
    }
  }

  private func fixed(_ offered: [String]) -> ChatValue {
    let current = row["effort"].text
    let effort = offered.contains(current) ? current : offered.last ?? ""
    let limit = row["maxEffort"].text
    let kept = DevModelPreferences.higher(than: effort, in: offered).contains(limit)
    var fields: [String: ChatValue] = [
      "effort": effort.isEmpty ? .null : .string(effort), "maxEffort": kept ? .string(limit) : .null
    ]
    if row["presetKey"] != .null { fields["editedFromDefault"] = .flag(true) }
    return row.devReplacing(fields)
  }
}

private struct DevModelFields: View {
  let row: ChatValue
  let models: [ChatValue]
  let change: (ChatValue) -> Void

  private var efforts: [String] {
    DevModelPreferences.model(row, models)?["efforts"].items.map(\.text) ?? []
  }

  private func apply(_ values: [String: ChatValue]) {
    var fields = values
    if row["presetKey"] != .null { fields["editedFromDefault"] = .flag(true) }
    change(row.devReplacing(fields))
  }

  private func text(_ name: String) -> Binding<String> {
    Binding(get: { row[name].text }, set: { value in
      var fields: [String: ChatValue] = [name: .string(value)]
      if name == "workTypeCustom" { fields["workTypeKey"] = .null }
      apply(fields)
    })
  }

  private var slug: Binding<String> {
    Binding(get: { row["modelSlug"].text }, set: { value in
      let offered = models.first { $0["slug"].text == value }?["efforts"].items.map(\.text) ?? []
      var fields = DevModelPreferences.efforts(row, for: offered)
      fields["modelSlug"] = .string(value)
      apply(fields)
    })
  }

  private var effort: Binding<String> {
    Binding(get: { row["effort"].text }, set: { value in
      let limit = row["maxEffort"].text
      let kept = DevModelPreferences.higher(than: value, in: efforts).contains(limit)
      apply(["effort": value.isEmpty ? .null : .string(value), "maxEffort": kept ? .string(limit) : .null])
    })
  }

  private var limit: Binding<String> {
    Binding(get: { row["maxEffort"].text }, set: { value in
      apply(["maxEffort": value.isEmpty ? .null : .string(value)])
    })
  }

  var body: some View {
    let current = row["modelSlug"].text
    Picker(devText("modelPreferences.columns.model"), selection: slug) {
      ForEach(Array(Set(models.map { $0["slug"].text } + [current])).sorted(), id: \.self) { value in
        Text(value.isEmpty ? devText("modelPreferences.picker.chooseModel") : value).tag(value)
      }
    }
    // A model no computer reports is typed, not picked.
    NessieTextField(devText("modelPreferences.picker.modelPlaceholder"), text: slug)
    Picker(devText("modelPreferences.columns.workType"), selection: Binding<String>(
      get: { row["workTypeKey"].text },
      set: { key in
        apply(key.isEmpty ? ["workTypeKey": .null]
          : ["workTypeKey": .string(key), "workTypeCustom": .string("")])
      })) {
        Text(devText("modelPreferences.picker.workTypePlaceholder")).tag("")
        ForEach(DevModelPreferences.workTypeKeys, id: \.self) { key in
          Text(devText("modelPreferences.workTypes." + key)).tag(key)
        }
      }
    if row["workTypeKey"] == .null {
      NessieTextField(devText("modelPreferences.columns.workType"), text: text("workTypeCustom"))
    }
    NessieTextField(devText("modelPreferences.columns.notes"), text: text("notes"))
    if !efforts.isEmpty {
      Picker(devText("modelPreferences.columns.effort"), selection: effort) {
        Text(devText("modelPreferences.effort.modelDefault")).tag("")
        ForEach(efforts, id: \.self) { Text($0).tag($0) }
      }
      let higher = DevModelPreferences.higher(than: row["effort"].text, in: efforts)
      if !higher.isEmpty {
        Picker(devText("modelPreferences.effort.upTo"), selection: limit) {
          Text(devText("modelPreferences.effort.same")).tag("")
          ForEach(higher, id: \.self) { Text($0).tag($0) }
        }
      }
    }
  }
}

/// What the team's computers can run now, or could when they were last seen.
struct DevModelCatalog: View {
  let view: ChatValue
  let canAdd: Bool
  let navigate: (String) -> Void
  let add: (ChatValue) -> Void

  var body: some View {
    let models = view["availableModels"].items
    let computers = view["connectedComputers"].count
    Section {
      if view["discoveryIncomplete"].yes {
        NessieNotice(devText("modelPreferences.models.discoveryIncomplete"), tone: .warning)
      }
      if computers == 0 && models.isEmpty {
        NessieNotice(devText("modelPreferences.empty.title") + ". " + devText("modelPreferences.empty.body"))
        NessieButton(devText("modelPreferences.empty.openComputers")) { navigate("/admin/computers") }
      } else {
        DevNote(text: summary(models, computers))
      }
      ForEach(models, id: \.self) { model in
        let efforts = model["efforts"].items.map(\.text)
        NessieListRow(
          model["displayName"].text,
          subtitle: devDetails(seen(model), efforts.isEmpty
            ? devText("modelPreferences.models.fixedEffort") : efforts.joined(separator: ", ")),
          leading: .dot(model["online"].yes ? .success : .neutral), subtitleLines: 3)
        if canAdd {
          NessieButton(devText("modelPreferences.models.addRowFor", ["name": model["displayName"].text]),
                       variant: .plain, size: .compact) { add(model) }
        }
      }
    } header: { Text(devText("modelPreferences.models.title")) }
  }

  private func summary(_ models: [ChatValue], _ computers: Int) -> String {
    let online = models.filter { $0["online"].yes }.count
    let all = online == models.count
    return devCount("modelPreferences.models." + (all ? "summaryAll" : "summaryPartial"), computers)
      .replacingOccurrences(of: "{{models}}", with: String(online))
      .replacingOccurrences(of: "{{online}}", with: String(online))
      .replacingOccurrences(of: "{{total}}", with: String(models.count))
  }

  private func seen(_ model: ChatValue) -> String {
    if model["online"].yes {
      let place = model["where"].text
      return place.isEmpty
        ? devCount("modelPreferences.models.computers", model["onlineComputers"].count) : place
    }
    guard let date = DevTime.date(model["lastSeenAt"].text) else {
      return devText("modelPreferences.models.offline")
    }
    let minutes = max(0, Int(-date.timeIntervalSinceNow / 60))
    if minutes < 1 { return devText("modelPreferences.models.offlineRecent") }
    if minutes < 60 { return devCount("modelPreferences.models.offlineMinutes", minutes) }
    if minutes < 1_440 { return devCount("modelPreferences.models.offlineHours", minutes / 60) }
    return devCount("modelPreferences.models.offlineDays", minutes / 1_440)
  }
}
