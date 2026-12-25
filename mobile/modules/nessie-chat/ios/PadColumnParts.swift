import Combine
import SwiftUI
import UIKit

final class PadSectionsState: ObservableObject {
  @Published var items: [StackSection] = []
  @Published var selected: String?
}

/// The app's sections, the ones an iPhone offers in its tab bar: the top of the iPad's list column.
struct PadSectionsView: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var state: PadSectionsState
  let open: (String) -> Void

  var body: some View {
    ScrollView {
      LazyVStack(spacing: 2) {
        ForEach(state.items) { item in row(item) }
      }
      .padding(.horizontal, 10)
      .padding(.vertical, 8)
    }
    .background(palette.list.ignoresSafeArea(edges: .bottom))
    .environment(\.colorScheme, palette.listScheme)
    .accessibilityIdentifier("nessie.interface.sections")
  }

  private func row(_ item: StackSection) -> some View {
    let selected = item.key == state.selected
    return Button {
      open(item.key)
    } label: {
      HStack(spacing: 12) {
        Image(systemName: item.symbol)
          .font(.body.weight(.medium))
          .frame(width: 28)
        Text(item.title)
          .font(.body.weight(selected ? .semibold : .regular))
          .lineLimit(1)
        Spacer(minLength: 8)
        if item.badge > 0 {
          Text(item.badge > 99 ? "99+" : String(item.badge))
            .font(.caption.weight(.semibold))
            .monospacedDigit()
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .foregroundStyle(palette.onAccent)
            .background(Capsule().fill(palette.accent))
        }
      }
      .foregroundStyle(palette.ink)
      .padding(.horizontal, 12)
      .frame(minHeight: 48)
      .background(
        RoundedRectangle(cornerRadius: 10, style: .continuous)
          .fill(selected ? palette.ink.opacity(0.12) : Color.clear)
      )
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(selected ? .isSelected : [])
  }
}

@MainActor
final class PadSecondaryContainer: UIViewController {
  private static let widthStorageKey = "nessie.pad.mailListWidth"

  let supplementary: UINavigationController
  let detail: UINavigationController
  let divider = UIView()
  private let dragHandle = UIView()
  private var customWidth: CGFloat?
  private var dragStartWidth: CGFloat = 0
  private var lastTripleAvailable: Bool?
  var onTripleColumnChanged: ((Bool) -> Void)?
  var showsSupplementary = false {
    didSet {
      guard oldValue != showsSupplementary else { return }
      viewIfLoaded?.setNeedsLayout()
    }
  }

  init(supplementary: UINavigationController, detail: UINavigationController, palette: ChatPalette) {
    self.supplementary = supplementary
    self.detail = detail
    if let saved = UserDefaults.standard.object(forKey: Self.widthStorageKey) as? Double {
      self.customWidth = CGFloat(saved)
    }
    super.init(nibName: nil, bundle: nil)
    divider.backgroundColor = UIColor(palette.divider)
    dragHandle.backgroundColor = .clear
    let pan = UIPanGestureRecognizer(target: self, action: #selector(handleSplitterPan(_:)))
    dragHandle.addGestureRecognizer(pan)
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    addChild(supplementary)
    view.addSubview(supplementary.view)
    supplementary.didMove(toParent: self)
    view.addSubview(divider)
    addChild(detail)
    view.addSubview(detail.view)
    detail.didMove(toParent: self)
    view.addSubview(dragHandle)
  }

  private func clampedWidth(for totalWidth: CGFloat) -> CGFloat {
    let minWidth: CGFloat = 280
    let maxWidth = max(minWidth, min(460, totalWidth - 320))
    let fallback = min(380, max(320, floor(totalWidth * 0.36)))
    return min(maxWidth, max(minWidth, customWidth ?? fallback))
  }

  @objc private func handleSplitterPan(_ gesture: UIPanGestureRecognizer) {
    let totalWidth = view.bounds.width
    guard totalWidth >= 620 else { return }
    let rtl = view.effectiveUserInterfaceLayoutDirection == .rightToLeft
    switch gesture.state {
    case .began:
      let width = supplementary.view.frame.width
      dragStartWidth = width > 0 ? width : clampedWidth(for: totalWidth)
    case .changed:
      let rawDelta = gesture.translation(in: view).x
      let delta = rtl ? -rawDelta : rawDelta
      let minWidth: CGFloat = 280
      let maxWidth = max(minWidth, min(460, totalWidth - 320))
      customWidth = min(maxWidth, max(minWidth, dragStartWidth + delta))
      view.setNeedsLayout()
      view.layoutIfNeeded()
    case .ended, .cancelled, .failed:
      if let customWidth {
        UserDefaults.standard.set(Double(customWidth), forKey: Self.widthStorageKey)
      }
    default:
      break
    }
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    let bounds = view.bounds
    let available = bounds.width >= 620
    let useTriple = showsSupplementary && available
    if lastTripleAvailable != available {
      lastTripleAvailable = available
      DispatchQueue.main.async { [weak self] in
        self?.onTripleColumnChanged?(available)
      }
    }
    supplementary.view.isHidden = !useTriple
    divider.isHidden = !useTriple
    dragHandle.isHidden = !useTriple
    if useTriple {
      let supWidth = clampedWidth(for: bounds.width)
      supplementary.view.frame = CGRect(x: 0, y: 0, width: supWidth, height: bounds.height)
      divider.frame = CGRect(x: supWidth, y: 0, width: 1, height: bounds.height)
      dragHandle.frame = CGRect(x: supWidth - 5.5, y: 0, width: 12, height: bounds.height)
      detail.view.frame = CGRect(
        x: supWidth + 1,
        y: 0,
        width: max(0, bounds.width - supWidth - 1),
        height: bounds.height
      )
    } else {
      detail.view.frame = bounds
    }
  }
}
