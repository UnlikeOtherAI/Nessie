import NessieUI
import SwiftUI
import UIKit

/// An Automations screen: its lines, and the sheet over them.
struct AutoScreen: View {
  let session: AdminSession
  let title: String
  let items: [AutoItem]
  var sheet: AutoSheet?
  var refresh: (() async -> Void)?

  var body: some View {
    AdminScreen(title: title, path: session.route.path, onRefresh: { await refresh?() }) {
      AutoItems(items: items)
    }
    .nessieSheet(
      sheet?.title ?? "",
      isPresented: Binding(get: { sheet != nil }, set: { if !$0 { sheet?.close() } })
    ) {
      if let sheet {
        sheet.content.interactiveDismissDisabled(sheet.locked)
      }
    }
  }
}

struct AutoItems: View {
  let items: [AutoItem]

  var body: some View {
    ForEach(items) { AutoItemView(item: $0) }
  }
}

struct AutoItemView: View {
  let item: AutoItem

  var body: some View {
    switch item.kind {
    case .row(let detail, let meta, let menu, let run):
      row(detail: detail, meta: meta, menu: menu, run: run)
    case .heading(let detail):
      VStack(alignment: .leading, spacing: 0) {
        NessieSectionHeader(item.label) {}
        if let detail { NessieNotice(detail) {}.nessiePageMargin() }
      }
    case .notice(let tone):
      NessieNotice(item.label, tone: Self.tone(tone)) {}.nessiePageMargin()
    case .button(let primary, let danger, let disabled, let run):
      NessieButton(
        item.label, variant: primary ? (danger ? .tinted : .primary) : .secondary, destructive: danger,
        fullWidth: true, action: run
      )
      .disabled(disabled)
      .nessiePageMargin()
    case .field(let field):
      typed(field)
    case .secret(let value, let detail, let error):
      NessieFormField(item.label, isRequired: true, help: detail, error: error) {
        NessieTextField("", text: value, isSecure: true, hasError: error != nil)
          .secretOnScreen(!value.wrappedValue.isEmpty)
      }
      .textInputAutocapitalization(.never)
      .autocorrectionDisabled()
      .nessiePageMargin()
    case .select, .tabs:
      choice
    case .toggle(let detail, let isOn, let run):
      NessieSwitchRow(item.label, detail: detail, isOn: Binding(
        get: { isOn }, set: { next in if next != isOn { run?() } }
      ))
      .disabled(run == nil)
    case .date(let date, let change):
      NessieDateField(item.label, selection: Binding(get: { date }, set: change), mode: .dateTime)
        .nessiePageMargin()
    case .code(let value):
      AutoCopyField(label: item.label, value: value)
    case .pager(let state):
      AdminPager(
        page: state.page, pageCount: state.pageCount, total: state.total, pageSize: state.pageSize,
        onPage: state.onPage, onPageSize: state.onPageSize)
    case .empty(let detail):
      NessieEmptyState(item.label, message: detail)
    case .loading:
      NessieSpinner(item.label)
    case .custom(let view):
      view
    }
  }

  private func row(
    detail: String?, meta: String?, menu: [AutoChoice], run: (() -> Void)?
  ) -> some View {
    HStack(spacing: NessieSpace.s4) {
      NessieListRow(
        item.label, subtitle: detail, meta: meta, accessory: run == nil ? .none : .chevron,
        titleLines: .max, subtitleLines: .max, action: run)
      if !menu.isEmpty {
        NessieMoreButton(items: menu.map { choice in
          NessieMenuItem(choice.label, destructive: choice.danger, action: choice.run)
        })
      }
    }
  }

  @ViewBuilder private func typed(_ field: AutoField) -> some View {
    let text = Binding<String>(
      get: { field.value },
      set: { next in
        guard !field.disabled, next != field.value, next.utf16.count <= field.limit else { return }
        field.change(next)
      })
    NessieFormField(item.label, isRequired: field.required, help: field.detail, error: field.error) {
      if field.area {
        NessieTextArea(field.placeholder, text: text, hasError: field.error != nil)
      } else {
        NessieTextField(field.placeholder, text: text, hasError: field.error != nil)
      }
    }
    .textInputAutocapitalization(field.verbatim ? .never : nil)
    .autocorrectionDisabled(field.verbatim)
    .disabled(field.disabled)
    .nessiePageMargin()
  }

  @ViewBuilder private var choice: some View {
    if case .select(let selected, let options) = item.kind {
      NessieFormField(item.label) {
        NessieSelect(
          item.label, selection: Self.selection(selected, options),
          options: options.map { NessieOption($0.id, $0.label) })
      }
      .nessiePageMargin()
    } else if case .tabs(let selected, let options) = item.kind {
      NessieTabStrip(
        selection: Self.selection(selected, options), tabs: options.map { NessieTab($0.id, $0.label) }
      )
      .accessibilityLabel(item.label)
    }
  }

  private static func selection(_ selected: String, _ options: [AutoChoice]) -> Binding<String> {
    Binding(
      get: { selected },
      set: { next in if next != selected { options.first { $0.id == next }?.run() } })
  }

  private static func tone(_ tone: AutoItem.Tone) -> NessieTone {
    switch tone {
    case .info: return .info
    case .warning: return .warning
    case .danger: return .danger
    case .success: return .success
    }
  }
}

/// A value to take elsewhere, with Copy under it.
private struct AutoCopyField: View {
  let label: String
  let value: String
  @State private var copied = false

  var body: some View {
    NessieFormField(label) {
      NessieCodeBlock(value)
      NessieButton(
        copied ? adminText("common.copied") : adminText("common.copy"), variant: .secondary
      ) {
        UIPasteboard.general.string = value
        copied = true
      }
    }
    .nessiePageMargin()
    .onChange(of: value) { _, _ in copied = false }
    .task(id: copied) {
      guard copied else { return }
      try? await Task.sleep(for: .seconds(2))
      if !Task.isCancelled { copied = false }
    }
  }
}
