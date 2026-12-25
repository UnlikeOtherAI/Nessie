import Foundation

// The route and settings checks need the Dev catalogue only as a name for each title.
func devText(_ key: String, _ values: [String: String] = [:]) -> String { key }
func deepText(_ key: String, _ values: [String: String] = [:]) -> String { key }

func workDate(_ raw: String) -> Date? { ISO8601DateFormatter().date(from: raw) }
