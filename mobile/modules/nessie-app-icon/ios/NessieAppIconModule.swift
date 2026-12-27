#if canImport(ExpoModulesCore)
import ExpoModulesCore
#endif
import UIKit

/// Switches the Home Screen icon between the dark default and the light alternative.
@MainActor
public enum NessieAppIcon {
    private static let lightIconName = "AppIconLight"

    public static var isSupported: Bool { UIApplication.shared.supportsAlternateIcons }

    public static var currentIcon: String {
        UIApplication.shared.alternateIconName == lightIconName ? "light" : "dark"
    }

    public static func setIcon(_ icon: String) async throws -> String {
        let name: String? = icon == "light" ? lightIconName : nil
        guard UIApplication.shared.alternateIconName != name else { return icon }
        try await UIApplication.shared.setAlternateIconName(name)
        return icon
    }
}

#if canImport(ExpoModulesCore)
public class NessieAppIconModule: Module {
    public func definition() -> ModuleDefinition {
        Name("NessieAppIcon")

        Function("isSupported") { () -> Bool in
            Thread.isMainThread
                ? MainActor.assumeIsolated { NessieAppIcon.isSupported }
                : DispatchQueue.main.sync { NessieAppIcon.isSupported }
        }

        Function("getIcon") { () -> String in
            Thread.isMainThread
                ? MainActor.assumeIsolated { NessieAppIcon.currentIcon }
                : DispatchQueue.main.sync { NessieAppIcon.currentIcon }
        }

        AsyncFunction("setIcon") { (icon: String, promise: Promise) in
            Task { @MainActor in
                do {
                    promise.resolve(try await NessieAppIcon.setIcon(icon))
                } catch {
                    promise.reject("ERR_APP_ICON", error.localizedDescription)
                }
            }
        }.runOnQueue(.main)
    }
}
#endif
