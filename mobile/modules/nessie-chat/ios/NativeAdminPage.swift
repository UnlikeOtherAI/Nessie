import NessieUI
import SwiftUI

struct NativeAdminPage<Catalog: View>: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dynamicTypeSize) private var textSize
  @ObservedObject var api: ChatAPI
  let action: ChatAction
  @ViewBuilder let catalog: () -> Catalog
  @State private var uploading = false
  @State private var drafts: [String: String] = [:]

  private var words: NessieStrings {
    var strings = palette.conversationStrings
    strings.previous = L("Previous")
    strings.next = L("Next")
    strings.pageOf = L("Page %1$lld of %2$lld").replacingOccurrences(of: "lld", with: "d")
    return strings
  }

  private func send(_ command: Int?, in snapshot: AdminSnapshot, clock: Date? = nil, colour: String? = nil) {
    guard let command, api.isActive, api.adminScreen?.revision == snapshot.revision else { return }
    let items = snapshot.screen.sheet?.items ?? snapshot.screen.items
    let key = "\(snapshot.revision):\(command)"
    if let colour {
      action("admin", key + ":" + colour)
      return
    }
    if let clock {
      action("admin", key + ":" + String(Int64((clock.timeIntervalSince1970 * 1_000).rounded())))
      return
    }
    guard let source = items.first(where: { $0.run == command }), let form = source.form else {
      action("admin", key)
      return
    }
    var values: [String: String] = [:]
    for field in items where field.form == form {
      if field.kind == .secret, source.kind == .submit {
        values[field.id] = drafts.removeValue(forKey: "secure:" + field.id) ?? ""
      } else if let value = field.value {
        values[field.id] = drafts[field.id] ?? value
      }
    }
    if let data = try? JSONEncoder().encode(values), let payload = String(data: data, encoding: .utf8) {
      action("admin", key + ":" + payload)
    }
  }

  @ViewBuilder private var content: some View {
    if let snapshot = api.adminScreen, snapshot.path == api.path {
      if snapshot.screen.sessionView == .catalog {
        ThemedList {
          holdNotice
          catalog()
          ForEach(snapshot.screen.items) { item in control(item, in: snapshot) }
        }
        .refreshable { await reread() }
      } else {
        NessieScreen(onRefresh: { await reread() }) {
          holdNotice
          ForEach(snapshot.screen.items) { item in control(item, in: snapshot) }
        }
      }
    } else {
      NessieSpinner()
    }
  }

  /// Why access is held, said on Credits and billing, the one place a manager may still open while it is
  /// (`BillingAccessNotice` on the web). What it says comes with the colours.
  @ViewBuilder private var holdNotice: some View {
    if api.path.hasPrefix("/admin/billing"),
      let notice = BillingNotice(palette.values["billingHold"], locale: palette.contentLocale) {
      NessieNotice(notice.body, title: notice.title, tone: .warning) {}
    }
  }

  /// Reads the screen again, as the web's pull to refresh refetches the page (`PhoneNavigationLayer`), and
  /// ends when the controller has answered with a newer screen.
  @MainActor private func reread() async {
    let before = api.adminScreen?.revision ?? 0
    guard api.isActive else { return }
    action("refresh", "")
    // A controller that does not answer must not leave the person holding the list.
    let deadline = Date().addingTimeInterval(15)
    while api.isActive, (api.adminScreen?.revision ?? 0) <= before, Date() < deadline {
      try? await Task.sleep(for: .milliseconds(40))
    }
  }

  var body: some View {
    let sheet = api.adminScreen?.screen.sheet
    content
    .nessieSheet(sheet?.title ?? "", isPresented: Binding(
      get: { sheet != nil },
      set: { shown in
        if !shown, !uploading, let snapshot = api.adminScreen { send(snapshot.screen.sheet?.close, in: snapshot) }
      })
    ) {
      if let snapshot = api.adminScreen, let current = snapshot.screen.sheet {
        ForEach(current.items) { item in
          control(item, in: snapshot)
            .disabled(uploading && ![.templateUpload, .browserSetup, .pushUpload].contains(item.kind))
        }.interactiveDismissDisabled(uploading)
      }
    }
    .onChange(of: api.adminScreen?.revision) { _, _ in
      guard let snapshot = api.adminScreen else { return }
      let fields = snapshot.screen.sheet?.items ?? snapshot.screen.items
      let secure = Set(fields.filter { $0.kind == .secret }.map { "secure:" + $0.id })
      let form = Set((snapshot.screen.items + fields).filter { $0.form != nil }.map { $0.id })
      drafts = drafts.filter { secure.contains($0.key) || form.contains($0.key) }
      // Reconcile a keystroke sent while the previous revision was being replaced.
      if let changed = fields.first(where: {
        $0.form != nil && $0.run != nil && $0.value != nil && drafts[$0.id] != nil && drafts[$0.id] != $0.value
      }) {
        send(changed.run, in: snapshot)
      }
    }
    .onChange(of: sheet != nil) { _, _ in
      let keep = Set(api.adminScreen?.screen.items.map(\.id) ?? [])
      drafts = drafts.filter { keep.contains($0.key) }
    }
    .nessieTheme(palette.conversationTheme)
    .environment(\.nessieStrings, words)
    .navigationBarTitleDisplayMode(.inline)
    .accessibilityIdentifier("nessie.native.admin")
  }

  @ViewBuilder private func formField(
    _ item: AdminSnapshot.Item, label: String, in snapshot: AdminSnapshot
  ) -> some View {
    if item.kind == .time || item.kind == .dateTime {
      NessieDateField(
        label,
        selection: Binding(
          get: {
            let milliseconds = Double(drafts[item.id] ?? item.value ?? "") ?? 0
            return Date(timeIntervalSince1970: milliseconds / 1_000)
          },
          set: {
            guard item.disabled != true else { return }
            drafts[item.id] = String(Int64(($0.timeIntervalSince1970 * 1_000).rounded()))
            send(item.run, in: snapshot)
          }
        ),
        mode: item.kind == .time ? .time : .dateTime
      ).disabled(item.disabled == true).nessiePageMargin()
    } else {
      let key = item.kind == .secret ? "secure:" + item.id : item.id
      let value = Binding<String>(
        get: { drafts[key] ?? item.value ?? "" },
        set: { text in
          guard item.disabled != true, text.utf16.count <= (item.limit ?? .max) else { return }
          drafts[key] = text
          send(item.run, in: snapshot)
        })
      if item.kind == .toggle {
        NessieSwitchRow(label, detail: item.detail, isOn: Binding(
          get: { value.wrappedValue == "true" }, set: { value.wrappedValue = String($0) }))
          .disabled(item.disabled == true)
      } else if item.kind == .area, item.richText == true, item.disabled != true {
        NessieRichTextEditor(label, text: value, labels: .reach).nessiePageMargin()
      } else {
        let verbatim = item.verbatim == true || item.kind == .secret
        NessieFormField(label, isRequired: item.required == true, help: item.detail, error: item.error) {
          if item.kind == .area {
            NessieTextArea(item.placeholder ?? "", text: value, hasError: item.error != nil)
          } else {
            NessieTextField(item.placeholder ?? "", text: value, isSecure: item.kind == .secret,
              hasError: item.error != nil)
              .secretOnScreen(item.kind == .secret && !value.wrappedValue.isEmpty)
          }
        }
        .textInputAutocapitalization(verbatim ? .never : nil)
        .autocorrectionDisabled(verbatim)
        .disabled(item.disabled == true).nessiePageMargin()
      }
    }
  }

  @ViewBuilder private func preference(_ item: AdminSnapshot.Item, in snapshot: AdminSnapshot) -> some View {
    let label = item.label ?? ""
    if item.kind == .switchRow {
      NessieSwitchRow(label, detail: item.detail, isOn: Binding(
        get: { item.checked == true },
        set: { if $0 != item.checked { send(item.run, in: snapshot) } }
      )).disabled(item.run == nil || item.run == 0)
    } else if item.kind == .colour {
      NessieColorPicker(label, value: item.value ?? "") { send(item.run, in: snapshot, colour: $0) }
        .disabled(item.disabled == true).nessiePageMargin()
    } else if let raw = item.value, let milliseconds = Double(raw) {
      NessieDateField(label, selection: Binding(
        get: { Date(timeIntervalSince1970: milliseconds / 1_000) },
        set: { send(item.run, in: snapshot, clock: $0) }
      ), mode: item.dateOnly == true ? .date : .time).nessiePageMargin()
    }
  }

  @ViewBuilder private func setup(_ item: AdminSnapshot.Item) -> some View {
    let completed = {
      guard let current = api.adminScreen, let command = current.screen.sheet?.items.first(where: {
        $0.id == item.id && $0.kind == item.kind
      })?.run else { return }
      self.send(command, in: current)
    }
    if item.kind == .browserSetup {
      AdminBrowserSetup(api: api, item: item, busy: $uploading, completed: completed)
    } else {
      AdminPushUpload(api: api, item: item, busy: $uploading, completed: completed)
    }
  }

  @ViewBuilder private func upload(_ item: AdminSnapshot.Item) -> some View {
    let completed: (String) -> Void = { receipt in
      guard let current = api.adminScreen, let command = current.screen.sheet?.items.first(where: {
        $0.id == item.id && $0.kind == item.kind
      })?.run else { return }
      action("admin", "\(current.revision):\(command):" + receipt)
    }
    if [.smsEvidence, .teamAvatar, .profileAvatar, .themeArchive, .workflowFile]
      .contains(item.kind) {
      AdminDocumentPicker(api: api, item: item, busy: $uploading, completed: completed)
    } else if item.kind == .newsImage || item.kind == .signatureImage {
      AdminImagePicker(api: api, item: item, busy: $uploading, completed: completed)
    } else {
      AdminTemplateUpload(api: api, item: item, busy: $uploading, completed: completed)
    }
  }

  @ViewBuilder private func choice(
    _ item: AdminSnapshot.Item, label: String, options: [AdminSnapshot.Choice], send: @escaping (Int?) -> Void
  ) -> some View {
    let selection = Binding<String>(
      get: { item.selected ?? "" },
      set: { value in
        if value != item.selected { send(options.first { $0.id == value }?.run) }
      })
    switch item.kind {
    case .tabs:
      NessieTabStrip(selection: selection, tabs: options.map { NessieTab($0.id, $0.label) })
        .accessibilityLabel(label)
    case .chips:
      NessieChipStrip {
        ForEach(options) { option in
          NessieChip(option.label, isSelected: option.id == item.selected) { selection.wrappedValue = option.id }
        }
      }
      .accessibilityLabel(label)
    case .select:
      NessieFormField(label) {
        NessieSelect(label, selection: selection, options: options.map { NessieOption($0.id, $0.label) })
      }.nessiePageMargin()
    default:
      EmptyView()
    }
  }

  @ViewBuilder private func imagePreview(_ item: AdminSnapshot.Item, label: String) -> some View {
    if let drawing = item.drawing {
      AdminDrawingPreview(drawing: drawing, label: label)
    } else {
      imagePreview(bytes: item.value, label: label)
    }
  }

  @ViewBuilder private func imagePreview(bytes: String?, label: String) -> some View {
    let path = api.path.split(separator: "?").first
    if api.showsPersonalSettings("profile", "appearance") || path == "/admin/organisation" || path == "/admin/finance"
      || path?.hasPrefix("/admin/agents/") == true,
       let value = bytes, value.utf8.count < 200_000,
       let data = Data(base64Encoded: value), let photo = UIImage(data: data) {
      NessieAvatar(name: label, image: Image(uiImage: photo), size: .xxl, shape: .tile)
    }
  }

  @ViewBuilder private func privateContent(_ item: AdminSnapshot.Item) -> some View {
    switch item.kind {
    case .webhookSecret:
      AdminWebhookSecret(api: api, item: item, busy: $uploading)
    case .keyReveal:
      AdminKeyReveal(api: api, item: item)
    case .code:
      AdminCopyField(item: item).privacySensitive(item.sensitive == true)
        .secretOnScreen(item.sensitive == true).nessiePageMargin()
    case .browserSetup, .pushUpload:
      setup(item)
    case .templateUpload, .newsImage, .signatureImage, .smsEvidence, .teamAvatar,
      .profileAvatar, .themeArchive, .workflowFile:
      upload(item)
    default:
      EmptyView()
    }
  }

  @ViewBuilder private func control(_ item: AdminSnapshot.Item, in snapshot: AdminSnapshot) -> some View {
    let send: (Int?) -> Void = { self.send($0, in: snapshot) }
    let label = item.label ?? ""
    let options = item.choices ?? []
    switch item.kind {
    case .switchRow, .clock, .colour:
      preference(item, in: snapshot)
    case .row:
      AdminListRow(api: api, item: item, label: label, options: options, send: send)
      if let lines = item.diff { AdminTextDiff(lines: lines).nessiePageMargin() }
    case .time, .dateTime, .field, .secret, .area, .toggle:
      formField(item, label: label, in: snapshot)
    case .imagePreview:
      imagePreview(item, label: label)
    case .mailBody, .mailFile:
      AdminMailItem(api: api, item: item).nessiePageMargin()
    case .markdown:
      NessieRichText(attributed: AttributedString(NessieRichMarkdown(item.value ?? "", size: textSize).rendered))
        .textSelection(.enabled).nessiePageMargin()
    case .message:
      NessieMessageRow(
        author: label, time: item.meta ?? "", avatar: NessieAvatar(name: label, icon: .bot, shape: .tile),
        text: item.value ?? "",
        menu: [[NessieMenuItem(item.copy ?? "", icon: .copy) { UIPasteboard.general.string = item.value }]])
    case .webhookSecret, .keyReveal, .code, .browserSetup, .pushUpload,
      .templateUpload, .newsImage, .signatureImage, .smsEvidence, .teamAvatar,
      .profileAvatar, .themeArchive, .workflowFile:
      privateContent(item)
    case .button, .submit:
      NessieButton(
        label, variant: item.primary == true ? (item.danger == true ? .tinted : .primary) : .secondary,
        destructive: item.danger == true, fullWidth: true
      ) { send(item.run) }
      .disabled(item.disabled == true)
      .nessiePageMargin()
    case .empty:
      NessieEmptyState(label, message: item.detail)
    case .workflowCanvas:
      if let graph = item.diagram, let command = item.run {
        AdminWorkflowCanvas(item: item, diagram: graph) { event in
          guard api.isActive, api.adminScreen?.revision == snapshot.revision,
                let data = try? JSONEncoder().encode(event),
                let value = String(data: data, encoding: .utf8) else { return }
          action("admin", "\(snapshot.revision):\(command):" + value)
        }.nessiePageMargin()
      }
    case .notice:
      NessieNotice(label, tone: item.tone.flatMap(NessieTone.init(rawValue:)) ?? .info).nessiePageMargin()
    case .loading:
      NessieSpinner(item.label)
    case .tabs, .chips, .select:
      choice(item, label: label, options: options, send: send)
    case .pager:
      NessiePager(
        page: item.page ?? 1, pageCount: item.pageCount, hasNext: item.next != nil,
        onPrevious: { send(item.previous) }, onNext: { send(item.next) })
    }
  }
}

extension AdminSnapshot {
  static func receive(owner: String, wire: String) {
    guard let snapshot = try? JSONDecoder().decode(AdminSnapshot.self, from: Data(wire.utf8)) else { return }
    DispatchQueue.main.async {
      guard let api = ChatSessions.shared.sessions[owner], api.isActive, api.isAdminPage,
        snapshot.path == api.path, snapshot.revision > (api.adminScreen?.revision ?? 0) else { return }
      api.adminScreen = snapshot
    }
  }
}

extension ChatAPI {
  /// A person's own settings have one screen and two addresses, in Admin and in Your settings.
  func showsPersonalSettings(_ names: String...) -> Bool {
    let path = self.path.split(separator: "?").first
    return names.contains { path == "/admin/personal/\($0)" || path == "/settings/\($0)" }
  }
}

private struct AdminCopyField: View {
  let item: AdminSnapshot.Item
  @State private var copied = false

  var body: some View {
    NessieFormField(item.label ?? "") {
      if let lines = item.diff { AdminTextDiff(lines: lines) } else { NessieCodeBlock(item.value ?? "") }
      NessieButton((copied ? item.copied : item.copy) ?? "", variant: .secondary) {
        guard let value = item.value else { return }
        if item.sensitive == true {
          SecretPasteboard.copy(value)
        } else {
          UIPasteboard.general.string = value
        }
        copied = true
      }
      .onChange(of: item.value) { _, _ in copied = false }
      .task(id: copied) {
        guard copied else { return }
        try? await Task.sleep(for: .seconds(2))
        if !Task.isCancelled { copied = false }
      }
    }
  }
}

private struct AdminListRow: View {
  private struct Source: Equatable {
    let portrait: String?
    let drawing: AdminDrawing?
  }

  let api: ChatAPI
  let item: AdminSnapshot.Item
  let label: String
  let options: [AdminSnapshot.Choice]
  let send: (Int?) -> Void
  @State private var picture: Image?

  private var leading: NessieRowLeading {
    if let mark = item.mark.flatMap(NessieMarkName.init(rawValue:)) { return .mark(mark) }
    return item.avatar == true ? .avatar(NessieAvatar(name: label, image: picture)) : .none
  }

  var body: some View {
    HStack(spacing: NessieSpace.s4) {
      NessieListRow(
        label, subtitle: item.diff == nil ? item.detail : nil, meta: item.meta,
        leading: leading,
        accessory: item.checked.map { $0 ? .check : .none } ?? (item.run == nil ? .none : .chevron),
        destructive: item.danger == true, titleLines: .max, subtitleLines: .max,
        action: item.run.map { command in { send(command) } })
      if !options.isEmpty {
        NessieMoreButton(items: options.map { choice in
          NessieMenuItem(choice.label, destructive: choice.danger == true) { send(choice.run) }
        })
      }
    }
    .task(id: Source(portrait: item.portrait, drawing: item.drawing)) {
      picture = nil
      if let drawing = item.drawing {
        let painted = await drawing.painted()
        if !Task.isCancelled { picture = painted.map(Image.init(uiImage:)) }
        return
      }
      if api.showsPersonalSettings("appearance") || api.path.split(separator: "?").first == "/admin/organisation",
         let url = item.portrait, url.hasPrefix("data:image/png;base64,"), url.utf8.count < 200_000,
         let data = Data(base64Encoded: String(url.dropFirst("data:image/png;base64,".count))),
         let image = UIImage(data: data) {
        picture = Image(uiImage: image)
        return
      }
      guard let path = item.portrait, path.hasPrefix("/api/"),
            let image = await ChatAvatarStore.shared.image(api, paths: [path]), !Task.isCancelled else { return }
      picture = Image(uiImage: image)
    }
  }
}

/// A page of the shared admin controllers, or the coding session one of them leads to.
struct AdminPageRoot: View {
  @ObservedObject var api: ChatAPI
  let action: ChatAction

  @ViewBuilder var body: some View {
    if api.adminScreen?.screen.sessionView != nil, api.adminScreen?.path == api.path {
      DevPage(api: api, path: api.path, action: action)
    } else {
      NativeAdminPage(api: api, action: action) { EmptyView() }
    }
  }
}
