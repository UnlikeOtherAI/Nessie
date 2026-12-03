import Foundation

/// A structural credential found in a draft. `range` is in UTF-16 units, as `NSRegularExpression` reports it.
struct ChatDetectedSecret: Equatable {
  enum Kind: Equatable {
    case anthropic, aws, databaseURL, github, highEntropy, jwt, openAI, pem, stripe, tokenAssignment
  }
  let kind: Kind
  let range: NSRange
}

/// The composer's copy of `packages/schemas/src/secret-scan.ts`: deterministic, structural detection of a
/// credential before a draft leaves the device. It never judges what a message means; every match is a
/// stable syntax (a provider prefix, a PEM boundary, URI user info, a header grammar, or a long random run).
enum ChatSecretScan {
  private static let keyName = "(?:[A-Za-z0-9]{1,30}[_-])?"
    + "(?:api[_-]?key|token|password|passwd|pwd|secret|authorization|credential)"
    + "(?:[_-][A-Za-z0-9]{1,30}){0,3}"
  private static let keySeparator = "[\"']?(?:\\s*[=:]\\s*[\"']?|(?:\\s*[=:])?\\s+bearer\\s+)"
  private static let providerPrefix = "^(?:sk-(?:proj-|ant-)?|(?:sk|rk)_(?:live|test)_|github_pat_|gh[pousr]_"
    + "|glpat-|xox[a-z]-|hf_|npm_|AIza|AKIA|ASIA|ABIA|ACCA)"
  private static let bullets = String(repeating: "•", count: 12)

  private struct Pattern {
    let kind: ChatDetectedSecret.Kind
    let source: String
    var options: NSRegularExpression.Options = []
  }

  private static func make(_ source: String, _ options: NSRegularExpression.Options = []) -> NSRegularExpression? {
    try? NSRegularExpression(pattern: source, options: options)
  }

  private static let patterns: [(kind: ChatDetectedSecret.Kind, expression: NSRegularExpression)] = [
    Pattern(kind: .pem, source: "-----BEGIN(?: [A-Z0-9]+)? PRIVATE KEY-----[\\s\\S]*?"
      + "-----END(?: [A-Z0-9]+)? PRIVATE KEY-----"),
    Pattern(kind: .stripe, source: "\\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\\b"),
    Pattern(kind: .github, source: "\\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\\b"),
    Pattern(kind: .github, source: "\\bglpat-[A-Za-z0-9_-]{20,}\\b"),
    Pattern(kind: .tokenAssignment, source: "\\bxox(?:a|b|p|r|s)-[A-Za-z0-9-]{20,}\\b"),
    Pattern(kind: .anthropic, source: "\\bsk-ant-[A-Za-z0-9_-]{20,}\\b"),
    Pattern(kind: .openAI, source: "\\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\\b"),
    Pattern(kind: .tokenAssignment, source: "\\b(?:hf|npm)_[A-Za-z0-9_-]{20,}\\b"),
    Pattern(kind: .tokenAssignment, source: "\\bAIza[A-Za-z0-9_-]{30,}\\b"),
    Pattern(kind: .aws, source: "\\b(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}\\b"),
    Pattern(kind: .databaseURL,
      source: "\\b(?:postgres(?:ql)?|mysql|mongodb(?:\\+srv)?|redis|amqps?|https?)://[^\\s/:]+:[^\\s@/]+@[^\\s/]+",
      options: .caseInsensitive),
    Pattern(kind: .jwt, source: "\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\b"),
    Pattern(kind: .tokenAssignment,
      source: "\\bhttps?://hooks\\.slack\\.com/services/[A-Za-z0-9]+/[A-Za-z0-9]+/[A-Za-z0-9]{16,}",
      options: .caseInsensitive),
    Pattern(kind: .tokenAssignment,
      source: "\\bhttps?://(?:ptb\\.|canary\\.)?discord(?:app)?\\.com/api/webhooks/\\d+/[A-Za-z0-9_-]{20,}",
      options: .caseInsensitive),
    Pattern(kind: .tokenAssignment, source: "(?<![A-Za-z0-9_-])(?:bot)?\\d{6,}:AA[A-Za-z0-9_-]{30,}",
      options: .caseInsensitive),
    Pattern(kind: .tokenAssignment,
      source: "(?<![A-Za-z0-9])" + keyName + keySeparator + "[^\\s\"'`]{12,}", options: .caseInsensitive),
  ].compactMap { pattern in make(pattern.source, pattern.options).map { (pattern.kind, $0) } }

  private static let identifierLabel = make("(?:sha(?:1|256|384|512)(?:sum)?|md5(?:sum)?|blake3|etag|checksum|digest"
    + "|integrity|(?:request|trace|span|session|correlation|commit|revision|build|run)[-_ ]?id)[\"'\\s:=_-]{0,4}$",
    .caseInsensitive)
  private static let identifierPrefix = make("^(?:sec|ref|run|req|job|evt|msg|css|obj|txn|nessie)[_-]",
    .caseInsensitive)
  private static let uuidShape = make(
    "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", .caseInsensitive)
  private static let gitObject = make("^[0-9a-f]{40}$", .caseInsensitive)
  private static let urlExpression = make("\\bhttps?://[^\\s<>\"'`]+", .caseInsensitive)
  private static let assignmentValue = make("^" + keyName + keySeparator + "(.+)$", .caseInsensitive)

  private static func matches(_ expression: NSRegularExpression?, _ value: String) -> Bool {
    expression?.firstMatch(in: value, range: NSRange(location: 0, length: (value as NSString).length)) != nil
  }

  private static func entropy(_ value: String) -> Double {
    var frequencies: [Character: Int] = [:]
    for character in value { frequencies[character, default: 0] += 1 }
    let total = Double(value.count)
    return frequencies.values.reduce(0.0) { sum, count in
      let probability = Double(count) / total
      return sum - probability * log2(probability)
    }
  }

  private static func classCount(_ value: String) -> Int {
    ["[a-z]", "[A-Z]", "\\d", "[_-]"].filter { matches(make($0), value) }.count
  }

  /// Text that names an identifier rather than a credential, immediately before a candidate.
  private static func labelled(_ text: NSString, at index: Int) -> Bool {
    let start = max(0, index - 64)
    return matches(identifierLabel, text.substring(with: NSRange(location: start, length: index - start)))
  }

  /// Path spans of URLs whose segments are names rather than keys; user info and queries are never excluded.
  private static func urlPathSpans(_ text: String, _ whole: NSRange) -> [NSRange] {
    let source = text as NSString
    return (urlExpression?.matches(in: text, range: whole) ?? []).map { match in
      let url = source.substring(with: match.range) as NSString
      let authority = NSMaxRange(url.range(of: "://"))
      let slash = url.range(of: "/", options: [],
        range: NSRange(location: authority, length: url.length - authority))
      let hostEnd = slash.location == NSNotFound ? url.length : slash.location
      let at = url.range(of: "@", options: .backwards,
        range: NSRange(location: authority, length: hostEnd - authority))
      let from = at.location == NSNotFound ? authority : NSMaxRange(at)
      let query = url.rangeOfCharacter(from: CharacterSet(charactersIn: "?#"))
      let to = query.location == NSNotFound ? url.length : query.location
      return NSRange(location: match.range.location + from, length: max(0, to - from))
    }
  }

  private static func highEntropy(_ text: String, _ whole: NSRange) -> [ChatDetectedSecret] {
    let source = text as NSString
    let urls = urlPathSpans(text, whole)
    let runs: [(String, (String, Int) -> Bool)] = [
      ("(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])", { value, index in
        !matches(uuidShape, value) && !matches(identifierPrefix, value) && !labelled(source, at: index)
          && classCount(value) >= 3 && entropy(value) >= 4
      }),
      ("(?<![A-Za-z0-9_-])(?:[0-9a-f]{32,}|[0-9A-F]{32,})(?![A-Za-z0-9_-])", { value, index in
        !matches(gitObject, value) && !labelled(source, at: index) && entropy(value) >= 3.5
      }),
      ("(?<![A-Za-z0-9+/=])[A-Za-z0-9+/]{32,}={0,2}(?![A-Za-z0-9+/])", { value, index in
        value.contains(where: { $0 == "+" || $0 == "=" }) && !labelled(source, at: index)
          && classCount(value) >= 3 && entropy(value) >= 4
      }),
    ]
    var found: [ChatDetectedSecret] = []
    for (pattern, accept) in runs {
      for match in make(pattern)?.matches(in: text, range: whole) ?? [] {
        let value = source.substring(with: match.range)
        guard accept(value, match.range.location) else { continue }
        let inUrl = urls.contains { match.range.location >= $0.location && match.range.location < NSMaxRange($0) }
        if !inUrl { found.append(ChatDetectedSecret(kind: .highEntropy, range: match.range)) }
      }
    }
    return found
  }

  /// Non-overlapping structural matches in source order. A provider match outranks the entropy runs on a span.
  static func detect(_ text: String) -> [ChatDetectedSecret] {
    let whole = NSRange(location: 0, length: (text as NSString).length)
    var candidates: [(secret: ChatDetectedSecret, priority: Int)] = []
    for pattern in patterns {
      for match in pattern.expression.matches(in: text, range: whole) {
        candidates.append((ChatDetectedSecret(kind: pattern.kind, range: match.range), 0))
      }
    }
    candidates += highEntropy(text, whole).map { ($0, 1) }
    let ordered = candidates.sorted { left, right in
      if left.secret.range.location != right.secret.range.location {
        return left.secret.range.location < right.secret.range.location
      }
      if left.secret.range.length != right.secret.range.length {
        return left.secret.range.length > right.secret.range.length
      }
      return left.priority < right.priority
    }
    var kept: [ChatDetectedSecret] = []
    for candidate in ordered {
      if let previous = kept.last, candidate.secret.range.location < NSMaxRange(previous.range) { continue }
      kept.append(candidate.secret)
    }
    return kept
  }

  /// Only the credential bytes of a match: an assignment's key name and separator are not part of the value.
  static func value(in text: String, of secret: ChatDetectedSecret) -> String {
    let matched = (text as NSString).substring(with: secret.range)
    guard secret.kind == .tokenAssignment,
      let match = assignmentValue?.firstMatch(in: matched,
        range: NSRange(location: 0, length: (matched as NSString).length)),
      match.numberOfRanges > 1
    else { return matched }
    return (matched as NSString).substring(with: match.range(at: 1))
  }

  private static func prefix(_ value: String, _ kind: ChatDetectedSecret.Kind) -> String {
    func lead(_ pattern: String, or fallback: String) -> String {
      guard let found = make(pattern, .caseInsensitive)?.firstMatch(in: value,
        range: NSRange(location: 0, length: (value as NSString).length))
      else { return fallback }
      return (value as NSString).substring(with: found.range)
    }
    switch kind {
    case .anthropic: return lead("^sk-ant-", or: "sk-ant-")
    case .aws: return String(value.prefix(4))
    case .databaseURL: return lead("^[a-z+]+://", or: "")
    case .github: return lead("^(?:github_pat_|gh[pousr]_|glpat-)", or: String(value.prefix(4)))
    case .highEntropy: return String(value.prefix(4))
    case .jwt: return "eyJ"
    case .openAI: return lead("^sk-(?:proj-)?", or: "sk-")
    case .pem: return lead("^-----BEGIN(?: [A-Z0-9]+)? PRIVATE KEY-----", or: "")
    case .stripe: return lead("^(?:sk|rk)_(?:live|test)_", or: String(value.prefix(3)))
    case .tokenAssignment:
      return lead("^" + keyName + keySeparator, or: lead(providerPrefix, or: ""))
    }
  }

  /// A display-safe value: the provider-identifying prefix and a fixed mask, never real key bytes.
  static func masked(_ value: String, kind: ChatDetectedSecret.Kind) -> String { prefix(value, kind) + bullets }

  /// The draft with every detected value masked, which is what is sent once the vault holds the secret.
  static func redacted(_ text: String) -> String {
    let source = text as NSString
    var result = ""
    var cursor = 0
    for secret in detect(text) {
      result += source.substring(with: NSRange(location: cursor, length: secret.range.location - cursor))
      result += masked(source.substring(with: secret.range), kind: secret.kind)
      cursor = NSMaxRange(secret.range)
    }
    return result + source.substring(from: cursor)
  }

  /// The key name offered when a credential is saved, from what was recognised.
  static func suggestedName(for kind: ChatDetectedSecret.Kind) -> String {
    switch kind {
    case .stripe: "STRIPE_API_KEY"
    case .github: "GITHUB_TOKEN"
    case .openAI: "OPENAI_API_KEY"
    case .anthropic: "ANTHROPIC_API_KEY"
    case .aws: "AWS_ACCESS_KEY_ID"
    case .databaseURL: "DATABASE_URL"
    default: "SERVICE_SECRET"
    }
  }
}
