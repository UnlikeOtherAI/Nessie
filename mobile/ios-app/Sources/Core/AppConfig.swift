import Foundation

/// Runtime variant and origin configuration. Values are supplied at build time by
/// `NessieAppConfig.generated.swift` generated from `mobile/app.json` and `mobile/variants/`.
public struct AppConfig: Sendable {
  public enum Variant: String, Sendable {
    case nessie
    case family
  }

  public struct VariantChrome: Sendable {
    public let paper: String
    public let ink: String
    public let muted: String
    public let accent: String
    public let accentStrong: String
  }

  public let variant: Variant
  public let appName: String
  public let bundleID: String
  public let scheme: String
  public let appGroup: String
  public let apiOrigin: String
  public let adminURL: String
  public let authCallbackURL: String
  public let consentCallbackURL: String
  public let usageEndpoint: String
  public let guidesURL: String
  public let version: String
  public let buildNumber: String
  public let chrome: VariantChrome

  public var isFamily: Bool { variant == .family }
  public var teamInterface: String { isFamily ? "family" : "work" }

  public var adminOrigin: String {
    guard let url = URL(string: adminURL), var components = URLComponents(url: url, resolvingAgainstBaseURL: false)
    else { return adminURL }
    components.path = ""
    components.query = nil
    components.fragment = nil
    return components.string ?? adminURL
  }

  public func adminDocumentURL(_ path: String) -> URL {
    let base = adminURL.hasSuffix("/") ? String(adminURL.dropLast()) : adminURL
    let suffix = path.hasPrefix("/") ? path : "/" + path
    return URL(string: base + suffix) ?? URL(string: adminURL) ?? URL(fileURLWithPath: "/")
  }

  public static var current: AppConfig {
    let env = ProcessInfo.processInfo.environment
    let base = NessieGeneratedConfig.default
    let apiOrigin = env["NESSIE_API_URL"].flatMap(Self.cleanOrigin) ?? base.apiOrigin
    let adminURL = env["NESSIE_ADMIN_URL"].flatMap(Self.cleanURL) ?? base.adminURL
    return AppConfig(
      variant: base.variant,
      appName: base.appName,
      bundleID: base.bundleID,
      scheme: base.scheme,
      appGroup: base.appGroup,
      apiOrigin: apiOrigin,
      adminURL: adminURL,
      authCallbackURL: base.authCallbackURL,
      consentCallbackURL: base.consentCallbackURL,
      usageEndpoint: base.usageEndpoint,
      guidesURL: base.guidesURL,
      version: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? base.version,
      buildNumber: Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? base.buildNumber,
      chrome: base.chrome
    )
  }

  private static func cleanOrigin(_ value: String) -> String? {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, let url = URL(string: trimmed),
          var parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
          parts.scheme == "http" || parts.scheme == "https", parts.host != nil else { return nil }
    parts.path = ""
    parts.query = nil
    parts.fragment = nil
    return parts.string
  }

  private static func cleanURL(_ value: String) -> String? {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, let url = URL(string: trimmed),
          url.scheme == "http" || url.scheme == "https", url.host != nil else { return nil }
    return trimmed.hasSuffix("/") ? String(trimmed.dropLast()) : trimmed
  }
}
