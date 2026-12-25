import NessieUI
import SwiftUI

/// How the selected cells look. Every choice is written at once, and the sheet behind it shows it.
/// The same page lives in docs/DocsSheetFormat.kt.
struct DocsSheetFormat: View {
  @ObservedObject var session: DocsSheetSession
  @State private var picking: Picking?
  @State private var code = ""
  @State private var borderStyle = "thin"
  @State private var borderColor = "#000000"

  private enum Picking: String, Identifiable {
    case text, fill, border
    var id: String { rawValue }
  }

  private static let sizes: [Double] = [8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 36, 48, 72]

  var body: some View {
    let style = session.style
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      HStack(spacing: NessieSpace.s8) {
        toggle(.bold, "format.bold", style.bold) { DocsSheetStyle(bold: $0) }
        toggle(.italic, "format.italic", style.italic) { DocsSheetStyle(italic: $0) }
        toggle(.underline, "format.underline", style.underline) { DocsSheetStyle(underline: $0) }
        toggle(.strikethrough, "format.strike", style.strike) { DocsSheetStyle(strike: $0) }
      }
      .nessiePageMargin()
      numbers(style)
      alignment(style)
      NessieSection(sheetsText("format.colors")) {
        NessieListRow(
          sheetsText("format.textColor"), leading: .icon(.textFormat), accessory: .value(name(style.fontColor))
        ) { picking = .text }
        NessieListRow(
          sheetsText("format.fillColor"), leading: .icon(.appearance), accessory: .value(name(style.background))
        ) { picking = .fill }
      }
      borders
      NessieButton(sheetsText("format.clear"), fullWidth: true) { session.clear("formatting") }.nessiePageMargin()
    }
    .disabled(session.isMoving)
    .onAppear { code = style.numberFormat ?? "" }
    .onChange(of: style.numberFormat) { _, next in code = next ?? "" }
    .nessieSheet(sheetsText("format.color"), isPresented: Binding(
      get: { picking != nil }, set: { if !$0 { picking = nil } }), size: .large
    ) { palette }
  }

  private func toggle(
    _ icon: NessieIconName, _ key: String, _ isOn: Bool?, _ change: @escaping (Bool) -> DocsSheetStyle
  ) -> some View {
    let active = isOn ?? false
    return NessieIconButton(icon, label: sheetsText(key), variant: active ? .filled : .tinted) {
      session.apply(change(!active))
    }
    .accessibilityAddTraits(active ? .isSelected : [])
  }

  @ViewBuilder private func numbers(_ style: DocsSheetStyle) -> some View {
    let current = style.numberFormat ?? "general"
    let known = DocsSheetRules.formats.first { $0.code.lowercased() == current.lowercased() }?.code
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(sheetsText("format.number")) {
        NessieSelect(
          sheetsText("format.custom"),
          selection: Binding<String?>(
            get: { known }, set: { next in if let next { session.apply(DocsSheetStyle(numberFormat: next)) } }),
          options: DocsSheetRules.formats.map { NessieOption($0.code, sheetsText("number." + $0.id)) })
      }
      NessieFormField(sheetsText("format.pattern"), help: sheetsText("format.patternHelp")) {
        NessieTextField("#,##0.00", text: $code)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .onSubmit { if !code.isEmpty { session.apply(DocsSheetStyle(numberFormat: code)) } }
      }
      HStack(spacing: NessieSpace.s8) {
        NessieButton(sheetsText("format.lessDecimals"), size: .compact) { session.decimals(by: -1) }
        NessieButton(sheetsText("format.moreDecimals"), size: .compact) { session.decimals(by: 1) }
      }
    }
    .nessiePageMargin()
  }

  @ViewBuilder private func alignment(_ style: DocsSheetStyle) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(sheetsText("format.align")) {
        NessieSelect(
          sheetsText("format.align"),
          selection: Binding(
            get: { style.hAlign ?? "general" }, set: { session.apply(DocsSheetStyle(hAlign: $0)) }),
          options: ["general", "left", "center", "right"].map { NessieOption($0, sheetsText("align." + $0)) })
      }
      NessieFormField(sheetsText("format.vertical")) {
        NessieSelect(
          sheetsText("format.vertical"),
          selection: Binding(
            get: { style.vAlign ?? "bottom" }, set: { session.apply(DocsSheetStyle(vAlign: $0)) }),
          options: ["top", "center", "bottom"].map { NessieOption($0, sheetsText("vertical." + $0)) })
      }
      NessieFormField(sheetsText("format.size")) {
        NessieSelect(
          sheetsText("format.size"),
          selection: Binding(
            get: { style.fontSize ?? session.layout?.fontSize ?? 13 },
            set: { session.apply(DocsSheetStyle(fontSize: $0)) }),
          options: sizes(style).map { NessieOption($0, String(Int($0))) })
      }
    }
    .nessiePageMargin()
    NessieSwitchRow(sheetsText("format.wrap"), isOn: Binding(
      get: { style.wrap ?? false }, set: { session.apply(DocsSheetStyle(wrap: $0)) }))
  }

  private func sizes(_ style: DocsSheetStyle) -> [Double] {
    let own = [style.fontSize, session.layout?.fontSize].compactMap { $0 }
    return Set(Self.sizes + own).sorted()
  }

  private var borders: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(sheetsText("format.borderStyle")) {
        NessieSelect(
          sheetsText("format.borderStyle"), selection: $borderStyle,
          options: ["thin", "medium", "thick", "double", "dotted"].map {
            NessieOption($0, sheetsText("border." + $0))
          })
      }
      .nessiePageMargin()
      NessieSection(sheetsText("format.borders")) {
        NessieListRow(
          sheetsText("format.borderColor"), leading: .icon(.appearance), accessory: .value(name(borderColor))
        ) { picking = .border }
        ForEach(["all", "outer", "inner", "top", "right", "bottom", "left", "none"], id: \.self) { edges in
          NessieListRow(sheetsText("edges." + edges)) {
            session.apply(DocsSheetStyle(
              borders: DocsSheetBorders(edges: edges, style: borderStyle, color: borderColor)))
          }
        }
      }
    }
  }

  /// The product's own palette, and a way back to the ordinary colour.
  private var palette: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieButton(sheetsText(picking == .border ? "format.black" : "format.noColor"), fullWidth: true) {
        choose(picking == .border ? "#000000" : "")
        picking = nil
      }
      .nessiePageMargin()
      TicketColourSheet(title: sheetsText("format.color"), current: current) { choose($0) }
    }
  }

  private var current: String {
    switch picking {
    case .text: return session.style.fontColor ?? ""
    case .fill: return session.style.background ?? ""
    default: return borderColor
    }
  }

  private func choose(_ hex: String) {
    switch picking {
    case .text: session.apply(DocsSheetStyle(fontColor: hex))
    case .fill: session.apply(DocsSheetStyle(background: hex))
    default: borderColor = hex
    }
  }

  private func name(_ hex: String?) -> String {
    guard let hex, !hex.isEmpty else { return sheetsText("format.noColor") }
    return hex == "#000000" ? sheetsText("format.black") : TicketColour.name(hex)
  }
}
