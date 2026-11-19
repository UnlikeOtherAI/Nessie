import ExpoModulesCore
import UIKit

/// The main scene supplies the window only while UIKit reports a hinge.
public class NessieImmersiveModule: Module {
    @MainActor private static weak var duoWindow: UIWindow?
    @MainActor private static var onDuoWindowChange: (() -> Void)?

    @MainActor public static func setDuoWindow(_ window: UIWindow?) {
        guard duoWindow !== window else { return }
        duoWindow = window
        onDuoWindowChange?()
    }

    public func definition() -> ModuleDefinition {
        Name("NessieImmersive")
        Events("onDuoWindowChange")

        OnStartObserving {
            Task { @MainActor [weak self] in
                Self.onDuoWindowChange = { [weak self] in self?.sendEvent("onDuoWindowChange", [:]) }
                Self.onDuoWindowChange?()
            }
        }

        OnStopObserving {
            Task { @MainActor in Self.onDuoWindowChange = nil }
        }

        Function("getDuoLayout") { () -> [String: Double]? in
            if Thread.isMainThread {
                return MainActor.assumeIsolated { Self.duoLayout() }
            }
            return DispatchQueue.main.sync { Self.duoLayout() }
        }
    }

    @MainActor private static func duoLayout() -> [String: Double]? {
        guard #available(iOS 27.1, *), let window = duoWindow else { return nil }
        let bounds = window.bounds
        let margins = window.edgeInsets(for: .safeArea(cornerAdaptation: .horizontal))
        var leading = margins.left
        var trailing = margins.right
        var railTop: CGFloat = 0
        var obstructions = window.reservedRegions(kind: .occlusion).map(\.frame)
        if let scene = window.windowScene, let status = scene.statusBarManager?.statusBarFrame {
            obstructions.append(window.convert(status, from: scene.coordinateSpace))
        }
        for obstruction in obstructions {
            let frame = obstruction.intersection(bounds)
            guard !frame.isEmpty, frame.width < bounds.width / 2 else { continue }
            if frame.midX < bounds.midX {
                leading = max(leading, frame.maxX - bounds.minX)
            } else {
                trailing = max(trailing, bounds.maxX - frame.minX)
                railTop = max(railTop, frame.maxY - bounds.minY)
            }
        }
        return ["left": Double(leading), "right": Double(trailing), "railTop": Double(railTop)]
    }
}
