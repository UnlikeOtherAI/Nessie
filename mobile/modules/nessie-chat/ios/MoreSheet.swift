import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// One section of the app, as the tab bar and the More sheet list it.
struct MoreSection: Decodable, Hashable, Identifiable {
  let id: String
  let title: String
  let symbol: String
}

struct MoreRequest: Decodable {
  let sections: [MoreSection]
  /// How many sections the tab bar shows before More.
  let barCount: Int
  let selected: String?
}

/// Presents the More sheet over whatever the app shows, native or web.
@MainActor
enum MoreSheetPresenter {
  static var send: (([String: Any]) -> Void)?
  private static weak var presented: UIViewController?

  static func present(_ request: MoreRequest, palette values: [String: String]) {
    guard presented == nil, let root = topController() else { return }
    let palette = ChatPalette()
    palette.values = values
    let sheet = MoreSheet(request: request, send: { send?($0) }, close: dismiss)
    let host = UIHostingController(rootView: AnyView(sheet.environmentObject(palette)))
    if let controller = host.sheetPresentationController {
      controller.detents = [.medium(), .large()]
      controller.prefersGrabberVisible = true
    }
    presented = host
    root.present(host, animated: true)
  }

  static func dismiss() {
    presented?.dismiss(animated: true)
    presented = nil
  }

  private static func topController() -> UIViewController? {
    var top = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows).first(where: \.isKeyWindow)?.rootViewController
    while let next = top?.presentedViewController { top = next }
    return top
  }
}

/// Every section, the tab bar's first. Tap one to open it; drag one to reorder, and the tab bar follows.
struct MoreSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var sections: [MoreSection]
  @State private var dragging: MoreSection?
  @State private var wobble = false
  private let original: [String]
  let barCount: Int
  let selected: String?
  let send: ([String: Any]) -> Void
  let close: () -> Void

  init(request: MoreRequest, send: @escaping ([String: Any]) -> Void, close: @escaping () -> Void) {
    _sections = State(initialValue: request.sections)
    original = request.sections.map(\.id)
    barCount = max(0, request.barCount)
    selected = request.selected
    self.send = send
    self.close = close
  }

  private let columns = Array(repeating: GridItem(.flexible(), spacing: 10), count: 4)

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 18) {
          group(L("Tab bar"), Array(sections.prefix(barCount)))
          group(L("More"), Array(sections.dropFirst(barCount)))
          Text(L("Drag a section to reorder it. The first four sit in the tab bar."))
            .font(.footnote).foregroundStyle(palette.textMuted)
        }
        .padding(16)
      }
      // A drag dropped between tiles still ends the reorder.
      .onDrop(of: [.text], delegate: MoreDropEnd(dragging: $dragging, finish: finishDrag))
      .navigationTitle(L("More")).navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(L("Done"), action: close) }
    }
    .tint(palette.link)
    .onChange(of: dragging) { _, now in
      guard !reduceMotion else { return }
      if now != nil {
        withAnimation(.easeInOut(duration: 0.12).repeatForever(autoreverses: true)) { wobble = true }
      } else {
        withAnimation(.easeOut(duration: 0.15)) { wobble = false }
      }
    }
    .onAppear { send(["type": "visibility", "visible": true]) }
    .onDisappear {
      if dragging != nil { finishDrag() }
      send(["type": "visibility", "visible": false])
    }
  }

  private func group(_ title: String, _ items: [MoreSection]) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(title.uppercased()).font(.footnote.weight(.semibold)).foregroundStyle(palette.textMuted)
      LazyVGrid(columns: columns, spacing: 14) {
        ForEach(items) { section in tile(section) }
      }
    }
  }

  private func tile(_ section: MoreSection) -> some View {
    let current = section.id == selected
    let index = sections.firstIndex(of: section) ?? 0
    return VStack(spacing: 6) {
      Image(systemName: section.symbol).font(.title2)
        .foregroundStyle(current ? palette.onAccent : palette.text)
        .frame(width: 58, height: 58)
        .background(current ? palette.accent : palette.controlSurface,
          in: RoundedRectangle(cornerRadius: 16, style: .continuous))
      Text(section.title).font(.caption).lineLimit(1).foregroundStyle(palette.text)
    }
    .frame(maxWidth: .infinity)
    .opacity(dragging == section ? 0.35 : 1)
    // Every tile wobbles while one moves, alternating direction like the home screen.
    .rotationEffect(.degrees(wobble ? (index.isMultiple(of: 2) ? 2.5 : -2.5) : 0))
    .contentShape(Rectangle())
    .contentShape(.dragPreview, RoundedRectangle(cornerRadius: 16, style: .continuous))
    .onTapGesture {
      send(["type": "select", "id": section.id])
      close()
    }
    .onDrag {
      dragging = section
      return NSItemProvider(object: section.id as NSString)
    }
    .onDrop(of: [.text], delegate: MoreDropTarget(target: section, sections: $sections, dragging: $dragging,
      finish: finishDrag))
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(current ? [.isButton, .isSelected] : .isButton)
  }

  private func finishDrag() {
    dragging = nil
    let order = sections.map(\.id)
    guard order != original else { return }
    send(["type": "order", "ids": order])
  }
}

private struct MoreDropTarget: DropDelegate {
  let target: MoreSection
  @Binding var sections: [MoreSection]
  @Binding var dragging: MoreSection?
  let finish: () -> Void

  func dropEntered(info: DropInfo) {
    guard let dragging, dragging != target, let from = sections.firstIndex(of: dragging),
      let to = sections.firstIndex(of: target)
    else { return }
    withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
      sections.move(fromOffsets: IndexSet(integer: from), toOffset: to > from ? to + 1 : to)
    }
  }

  func dropUpdated(info: DropInfo) -> DropProposal? { DropProposal(operation: .move) }

  func performDrop(info: DropInfo) -> Bool {
    finish()
    return true
  }
}

private struct MoreDropEnd: DropDelegate {
  @Binding var dragging: MoreSection?
  let finish: () -> Void
  func dropUpdated(info: DropInfo) -> DropProposal? { DropProposal(operation: .move) }
  func performDrop(info: DropInfo) -> Bool {
    if dragging != nil { finish() }
    return true
  }
}
