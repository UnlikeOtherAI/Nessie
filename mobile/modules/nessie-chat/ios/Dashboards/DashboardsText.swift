import Foundation

// The words of the native dashboard screens, from `Dashboards.xcstrings`: the admin's `dashboards`
// namespace, with `projects.` and `common.` in front of the keys borrowed from those.

func dashboardsText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "Dashboards")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}
