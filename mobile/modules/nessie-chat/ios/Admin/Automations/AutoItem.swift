import SwiftUI

/// One choice of a select, a tab strip or a row's menu.
struct AutoChoice: Identifiable {
  let id: String
  let label: String
  var danger = false
  var run: () -> Void = {}

  init(_ id: String, _ label: String, danger: Bool = false, run: @escaping () -> Void = {}) {
    self.id = id
    self.label = label
    self.danger = danger
    self.run = run
  }
}

/// What a typed field needs beside its label.
struct AutoField {
  var value: String
  var area = false
  var placeholder = ""
  var detail: String?
  var error: String?
  var required = false
  var disabled = false
  var limit = Int.max
  /// Nothing is capitalised or corrected: addresses, codes, JSON.
  var verbatim = false
  var change: (String) -> Void
}

/// A page of a list, with the ways out of it.
struct AutoPagerState {
  let page: Int
  let pageCount: Int
  let total: Int?
  let pageSize: Int
  let onPage: (Int) -> Void
  let onPageSize: (Int) -> Void
}

/// One line of an Automations screen. The screens state what they show; `AutoItemView` draws it with NessieUI.
struct AutoItem: Identifiable {
  enum Tone { case info, warning, danger, success }

  enum Kind {
    case row(detail: String?, meta: String?, menu: [AutoChoice], run: (() -> Void)?)
    case heading(detail: String?)
    case notice(Tone)
    case button(primary: Bool, danger: Bool, disabled: Bool, run: () -> Void)
    case field(AutoField)
    case secret(Binding<String>, detail: String?, error: String?)
    case select(selected: String, options: [AutoChoice])
    case toggle(detail: String?, isOn: Bool, run: (() -> Void)?)
    case date(Date, change: (Date) -> Void)
    case code(String)
    case tabs(selected: String, options: [AutoChoice])
    case pager(AutoPagerState)
    case empty(detail: String?)
    case loading
    case custom(AnyView)
  }

  let id: String
  let label: String
  let kind: Kind

  static func row(
    _ id: String, _ label: String, detail: String? = nil, meta: String? = nil, menu: [AutoChoice] = [],
    run: (() -> Void)? = nil
  ) -> AutoItem {
    AutoItem(id: id, label: label, kind: .row(
      detail: Auto.filled(detail), meta: Auto.filled(meta), menu: menu, run: run))
  }

  static func heading(_ id: String, _ label: String, detail: String? = nil) -> AutoItem {
    AutoItem(id: id, label: label, kind: .heading(detail: Auto.filled(detail)))
  }

  static func notice(_ id: String, _ label: String, _ tone: Tone = .info) -> AutoItem {
    AutoItem(id: id, label: label, kind: .notice(tone))
  }

  static func button(
    _ id: String, _ label: String, primary: Bool = false, danger: Bool = false, disabled: Bool = false,
    run: @escaping () -> Void
  ) -> AutoItem {
    AutoItem(id: id, label: label, kind: .button(primary: primary, danger: danger, disabled: disabled, run: run))
  }

  static func field(_ id: String, _ label: String, _ field: AutoField) -> AutoItem {
    AutoItem(id: id, label: label, kind: .field(field))
  }

  static func secret(
    _ id: String, _ label: String, _ value: Binding<String>, detail: String? = nil, error: String? = nil
  ) -> AutoItem {
    AutoItem(id: id, label: label, kind: .secret(value, detail: detail, error: error))
  }

  /// A select; with nothing to choose it is a row that says so.
  static func select(
    _ id: String, _ label: String, _ selected: String, _ options: [(String, String)], empty: String = "",
    choose: @escaping (String) -> Void
  ) -> AutoItem {
    if options.isEmpty { return row(id, label, detail: empty) }
    return AutoItem(id: id, label: label, kind: .select(
      selected: selected, options: options.map { option in AutoChoice(option.0, option.1) { choose(option.0) } }))
  }

  /// A switch; without a command it shows its state and cannot be moved.
  static func toggle(
    _ id: String, _ label: String, _ isOn: Bool, detail: String? = nil, run: (() -> Void)?
  ) -> AutoItem {
    AutoItem(id: id, label: label, kind: .toggle(detail: Auto.filled(detail), isOn: isOn, run: run))
  }

  static func date(_ id: String, _ label: String, _ value: Date, change: @escaping (Date) -> Void) -> AutoItem {
    AutoItem(id: id, label: label, kind: .date(value, change: change))
  }

  static func code(_ id: String, _ label: String, _ value: String) -> AutoItem {
    AutoItem(id: id, label: label, kind: .code(value))
  }

  static func tabs(_ id: String, _ label: String, _ selected: String, _ options: [AutoChoice]) -> AutoItem {
    AutoItem(id: id, label: label, kind: .tabs(selected: selected, options: options))
  }

  static func empty(_ id: String, _ label: String, detail: String? = nil) -> AutoItem {
    AutoItem(id: id, label: label, kind: .empty(detail: detail))
  }

  static func loading(_ id: String, _ label: String? = nil) -> AutoItem {
    AutoItem(id: id, label: label ?? adminText("common.loading"), kind: .loading)
  }

  static func custom<Content: View>(_ id: String, @ViewBuilder _ content: () -> Content) -> AutoItem {
    AutoItem(id: id, label: "", kind: .custom(AnyView(content())))
  }
}

/// What an Automations screen shows over itself.
struct AutoSheet {
  let title: String
  /// A sheet that is writing stays until the answer is in.
  var locked = false
  let close: () -> Void
  let content: AnyView

  init(_ title: String, locked: Bool = false, items: [AutoItem], close: @escaping () -> Void) {
    self.title = title
    self.locked = locked
    self.close = close
    content = AnyView(AutoItems(items: items))
  }

  init<Content: View>(
    _ title: String, locked: Bool = false, close: @escaping () -> Void, @ViewBuilder content: () -> Content
  ) {
    self.title = title
    self.locked = locked
    self.close = close
    self.content = AnyView(content())
  }
}
