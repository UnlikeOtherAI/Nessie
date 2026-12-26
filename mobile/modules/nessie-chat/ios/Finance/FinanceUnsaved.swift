import NessieUI
import SwiftUI
import UIKit

/// The one rule for every finance form that keeps nothing on the device: it says whether it holds input,
/// and the page or sheet around it asks before Back, a swipe or an in-page tab drops it.
extension View {
  func financeUnsaved(_ dirty: Bool) -> some View {
    transformPreference(FinanceUnsavedKey.self) { $0 = $0 || dirty }
  }
}

private struct FinanceUnsavedKey: PreferenceKey {
  static let defaultValue = false
  static func reduce(value: inout Bool, nextValue: () -> Bool) { value = nextValue() || value }
}

@MainActor
final class FinanceLeave: ObservableObject {
  @Published fileprivate(set) var dirty = false
  @Published fileprivate var pending: (() -> Void)?

  /// Runs `leave` at once when nothing was typed, and after the person agrees otherwise.
  func go(_ leave: @escaping () -> Void) {
    if dirty { pending = leave } else { leave() }
  }
}

private struct FinanceLeaveKey: EnvironmentKey {
  static let defaultValue: FinanceLeave? = nil
}

extension EnvironmentValues {
  var financeLeave: FinanceLeave? {
    get { self[FinanceLeaveKey.self] }
    set { self[FinanceLeaveKey.self] = newValue }
  }
}

struct FinanceLeaveGuard: ViewModifier {
  /// What Back does here.
  let back: () -> Void
  @StateObject private var leave = FinanceLeave()

  func body(content: Content) -> some View {
    content
      .environment(\.financeLeave, leave)
      .onPreferenceChange(FinanceUnsavedKey.self) { dirty in
        MainActor.assumeIsolated { leave.dirty = dirty }
      }
      .navigationBarBackButtonHidden(leave.dirty)
      .interactiveDismissDisabled(leave.dirty)
      .toolbar {
        if leave.dirty {
          NessieBarItems(placement: .topBarLeading) {
            NessieIconButton(.chevronLeft, label: L("Back")) { leave.go(back) }
          }
        }
      }
      .background(FinanceLeaveHold(held: leave.dirty) { leave.go(back) }.accessibilityHidden(true))
      .nessieConfirm(financeCopy("agentPage.save.leaveTitle"),
                     isPresented: Binding(get: { leave.pending != nil }, set: { if !$0 { leave.pending = nil } }),
                     confirmTitle: financeCopy("agentPage.save.discard"),
                     cancelTitle: financeCopy("agentPage.save.stay")) {
        let next = leave.pending
        leave.pending = nil
        next?()
      }
  }
}

/// A finance page's scroll. A pull rebuilds what is on it, so with something typed it asks first, as
/// leaving does.
struct FinanceScreen<Content: View>: View {
  let refresh: () -> Void
  @ViewBuilder let content: () -> Content
  @Environment(\.financeLeave) private var leave

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: {
      await MainActor.run {
        if let leave { leave.go(refresh) } else { refresh() }
      }
    }, content: {
      FinanceBusinessRow()
      content()
    })
  }
}

/// Marks a hosted page that must be asked before it is left, so the navigation stack's swipes honour it.
final class LeaveHoldView: UIView {
  var held = false { didSet { apply() } }
  /// Asks, then does what the page's own Back does.
  var ask: () -> Void = {}

  override func didMoveToWindow() {
    super.didMoveToWindow()
    DispatchQueue.main.async { [weak self] in self?.apply() }
  }

  private func apply() {
    guard window != nil else { return }
    var responder: UIResponder? = next
    while let current = responder, !(current is UINavigationController) { responder = current.next }
    // The swipe from anywhere has UIKit's own delegate; the edge swipe is asked through the stack's.
    if #available(iOS 26.0, *) {
      (responder as? UINavigationController)?.interactiveContentPopGestureRecognizer?.isEnabled = !held
    }
  }
}

extension UIView {
  var leaveHold: LeaveHoldView? {
    if let hold = self as? LeaveHoldView, hold.held { return hold }
    return subviews.lazy.compactMap(\.leaveHold).first
  }
}

private struct FinanceLeaveHold: UIViewRepresentable {
  let held: Bool
  let ask: () -> Void

  func makeUIView(context: Context) -> LeaveHoldView {
    let view = LeaveHoldView()
    view.isUserInteractionEnabled = false
    return view
  }

  func updateUIView(_ view: LeaveHoldView, context: Context) {
    view.ask = ask
    view.held = held
  }

  static func dismantleUIView(_ view: LeaveHoldView, coordinator: ()) {
    view.held = false
  }
}

/// A row that leaves the page, asking first when something was typed.
struct FinanceLeaveRow: View {
  let label: String
  var subtitle: String?
  let open: () -> Void
  @Environment(\.financeLeave) private var leave

  var body: some View {
    NessieListRow(label, subtitle: subtitle, accessory: .chevron) {
      if let leave { leave.go(open) } else { open() }
    }
  }
}
