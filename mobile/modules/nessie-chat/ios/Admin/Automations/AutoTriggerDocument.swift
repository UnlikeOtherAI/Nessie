import Foundation

/// The fields of a trigger that reads a space's documents as they change (`TriggerDocument.tsx`).
extension AutoTriggerModel {
  private func document(typed: Bool = false, _ edit: @escaping (inout AutoDocumentForm) -> Void) {
    change(typed: typed) { edit(&$0.document) }
  }

  var documentItems: [AutoItem] {
    let now = form.document
    let tree = AutoPageTree(pages.rows(pagesPath), space: now.spaceID)
    let spaceError = spacesPath == nil || spaces.failure == nil ? [] : spaces.state(session, prefix: "spaces-") ?? []
    var items = spaceError
    items += place(tree)
    items += pageItems(tree)
    items += labelItems(tree)
    items += kindItems(tree)
    items += fireItems
    let seconds = Int(now.quiet) ?? 0
    let window = seconds > 0 ? Auto.quiet(seconds) : ""
    items.append(.field("quiet", adminText("triggers.document.quietWindow"), AutoField(
      value: now.quiet, detail: adminText("triggers.document.quietHelp", ["window": window]),
      error: errors["quietSeconds"], verbatim: true,
      change: { [weak self] text in self?.document(typed: true) { $0.quiet = text } })))
    items.append(.field("instructions", adminText("triggers.document.instructions"), AutoField(
      value: now.instructions, area: true, placeholder: adminText("triggers.document.instructionsExample"),
      detail: adminText("triggers.document.instructionsHelp"), error: errors["instructions"],
      change: { [weak self] text in self?.document(typed: true) { $0.instructions = text } })))
    return items
  }

  private func place(_ tree: AutoPageTree) -> [AutoItem] {
    let now = form.document
    var offered = spaces.rows(spacesPath).filter { $0.id == now.spaceID || Self.narrower($0) == nil }
    if let known = space.value(spacePath), known.id == now.spaceID { offered.append(known) }
    var items: [AutoItem] = [.select(
      "space", adminText("triggers.document.space"), now.spaceID,
      offered.map { ($0.id, Auto.joined([$0["name"].text, Self.narrower($0)])) },
      empty: adminText("triggers.document.noSpace")
    ) { [weak self] id in
      self?.pageFilter = ""
      self?.document {
        $0.spaceID = id
        $0.folderID = ""
        $0.pages = []
      }
    }]
    items.append(.notice("space-help", adminText("triggers.document.spaceAudienceHelp")))
    items += refused("spaceId")
    let folders = tree.folders.map { ($0.id, $0.title) }
    items.append(.select(
      "folder", adminText("triggers.document.folder"), now.folderID,
      [("", adminText("triggers.document.wholeSpace"))] + folders
    ) { [weak self] id in
      self?.document {
        $0.folderID = id
        $0.pages = tree.keep($0.pages, folder: id, kinds: $0.kinds)
      }
    })
    items.append(.notice("folder-help", adminText("triggers.document.folderHelp")))
    return items + refused("folderPageId")
  }

  private func pageItems(_ tree: AutoPageTree) -> [AutoItem] {
    let now = form.document
    let watched = tree.watched(folder: now.folderID, kinds: now.kinds)
    let wanted = pageFilter.trimmingCharacters(in: .whitespaces)
    var ids = now.pages
    ids += watched.filter { row in
      !now.pages.contains(row.id) && (wanted.isEmpty || row.title.localizedCaseInsensitiveContains(wanted))
    }.map(\.id)
    var items: [AutoItem] = [.field("page-filter", adminText("triggers.document.pages"), AutoField(
      value: pageFilter,
      placeholder: now.folderID.isEmpty ? adminText("triggers.document.everyPageSpace")
        : adminText("triggers.document.everyPageFolder"),
      detail: adminText("triggers.document.pagesHelp", ["max": String(AutoDocumentForm.maxPages)]), verbatim: true,
      change: { [weak self] text in self?.pageFilter = text }))]
    items += ids.map { id -> AutoItem in
      let on = now.pages.contains(id)
      let title = watched.first { $0.id == id }?.title ?? adminText("triggers.document.unlistedPage")
      return .toggle(
        "page-" + id, title, on, run: !on && now.pages.count >= AutoDocumentForm.maxPages ? nil : { [weak self] in
          self?.document { $0.pages = Auto.toggled($0.pages, id, !on) }
        })
    }
    return items + refused("pageIds")
  }

  private func labelItems(_ tree: AutoPageTree) -> [AutoItem] {
    let now = form.document
    let full = now.labels.count >= AutoDocumentForm.maxLabels
    let typed = labelDraft.trimmingCharacters(in: .whitespaces)
    var items: [AutoItem] = [.field("label", adminText("triggers.document.labels"), AutoField(
      value: labelDraft, placeholder: adminText("triggers.document.anyLabel"),
      detail: adminText("triggers.document.labelsHelp"), disabled: full, verbatim: true,
      change: { [weak self] text in self?.labelDraft = text }))]
    if !typed.isEmpty, !now.labels.contains(typed) {
      items.append(.button(
        "add-label", adminText("triggers.document.watchLabel", ["label": typed]), disabled: full
      ) { [weak self] in
        self?.labelDraft = ""
        self?.document { $0.labels.append(typed) }
      })
    }
    let known = tree.labels(folder: now.folderID, kinds: now.kinds).filter { !now.labels.contains($0) }
    items += (now.labels + known).map { name -> AutoItem in
      let on = now.labels.contains(name)
      return .toggle("label-" + name, name, on, run: !on && full ? nil : { [weak self] in
        self?.document { $0.labels = Auto.toggled($0.labels, name, !on) }
      })
    }
    return items + refused("labels")
  }

  private func kindItems(_ tree: AutoPageTree) -> [AutoItem] {
    func kind(_ id: String, _ label: String, _ detail: String) -> AutoItem {
      let on = form.document.kinds.contains(id)
      return .toggle("kind-" + id, label, on, detail: detail) { [weak self] in
        self?.document {
          $0.kinds = Auto.toggled($0.kinds, id, !on)
          $0.pages = tree.keep($0.pages, folder: $0.folderID, kinds: $0.kinds)
        }
      }
    }
    return [
      .heading(
        "kinds", adminText("triggers.document.wakeTitle"), detail: adminText("triggers.document.spreadsheetHint")),
      kind(
        "document", adminText("triggers.document.kinds.document.label"),
        adminText("triggers.document.kinds.document.description")),
      kind(
        "file", adminText("triggers.document.kinds.file.label"),
        adminText("triggers.document.kinds.file.description"))
    ] + refused("kinds")
  }

  private var fireItems: [AutoItem] {
    [
      .select("fire", adminText("triggers.document.fireOnLabel"), form.document.fireOn, [
        ("save", adminText("triggers.document.fireOn.save")), ("publish", adminText("triggers.document.fireOn.publish"))
      ]) { [weak self] next in self?.document { $0.fireOn = next } },
      .toggle(
        "edits", adminText("triggers.document.includeAgentEdits"), form.document.agentEdits,
        detail: adminText("triggers.document.includeAgentEditsHelp")
      ) { [weak self] in self?.document { $0.agentEdits.toggle() } }
    ] + refused("fireOn") + refused("includeAgentEdits")
  }
}

/// A space's pages by their path, as the pickers offer them (`documentPickerOptions`).
struct AutoPageTree {
  struct Row {
    let id: String
    let title: String
  }

  private let pages: [ChatValue]
  private let byID: [String: ChatValue]

  init(_ rows: [ChatValue], space: String) {
    pages = rows.filter { $0["spaceId"].text == space }
    byID = Dictionary(pages.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
  }

  private func parents(_ page: ChatValue) -> [ChatValue] {
    var above: [ChatValue] = []
    var seen: Set<String> = [page.id]
    var next = page["parentPageId"].text
    while !next.isEmpty, seen.insert(next).inserted, let folder = byID[next] {
      above.append(folder)
      next = folder["parentPageId"].text
    }
    return above
  }

  private func row(_ page: ChatValue) -> Row {
    let names = [page["title"].text] + parents(page).map { $0["title"].text }
    return Row(id: page.id, title: names.reversed().joined(separator: " / "))
  }

  private func sorted(_ rows: [Row]) -> [Row] {
    rows.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
  }

  private func inside(folder: String, kinds: [String]) -> [ChatValue] {
    pages.filter { page in
      kinds.contains(page["kind"].text) && (folder.isEmpty || parents(page).contains { $0.id == folder })
    }
  }

  var folders: [Row] { sorted(pages.filter { $0["kind"].text == "folder" }.map(row)) }
  func watched(folder: String, kinds: [String]) -> [Row] { sorted(inside(folder: folder, kinds: kinds).map(row)) }
  func labels(folder: String, kinds: [String]) -> [String] {
    Set(inside(folder: folder, kinds: kinds).flatMap { Auto.strings($0["labels"]) }).sorted()
  }

  /// A page outside what is watched never fires, so it leaves; one not listed here is left for the server to name.
  func keep(_ ids: [String], folder: String, kinds: [String]) -> [String] {
    let still = Set(inside(folder: folder, kinds: kinds).map(\.id))
    return ids.filter { still.contains($0) || byID[$0] == nil }
  }
}

extension Auto {
  /// "45 s", "1 h 30 min": a quiet window as a person says it (`formatQuietWindow`).
  static func quiet(_ seconds: Int) -> String {
    func said(_ count: Int, _ word: (String) -> String) -> String? { count > 0 ? word(String(count)) : nil }
    let parts = [
      said(seconds / 3600) { adminText("triggers.document.duration.hours", ["count": $0]) },
      said(seconds % 3600 / 60) { adminText("triggers.document.duration.minutes", ["count": $0]) },
      said(seconds % 60) { adminText("triggers.document.duration.seconds", ["count": $0]) }
    ]
    return joined(parts, " ")
  }
}
