import NessieUI

/// Whose service a mailbox or a conversation is, as the web decides it (`mailProviderOf`, `CommsProviderMark`).
/// A provider becomes a picture here and nowhere else.
func mailProviderMark(source: String, address: String) -> NessieMarkName {
  if source == "gmail" { return .gmail }
  let domain = address.split(separator: "@").last.map { $0.trimmingCharacters(in: .whitespaces).lowercased() } ?? ""
  if ["gmail.com", "googlemail.com"].contains(domain) { return .gmail }
  let label = domain.split(separator: ".").first.map(String.init) ?? ""
  if ["hotmail.com", "live.com", "msn.com", "outlook.com"].contains(domain) ||
    (domain.contains(".") && ["hotmail", "live", "outlook"].contains(label)) { return .outlook }
  if (domain.contains(".") && ["yahoo", "ymail"].contains(label)) || domain == "rocketmail.com" { return .yahooMail }
  if ["icloud.com", "mac.com", "me.com"].contains(domain) { return .icloud }
  return .envelope
}

/// The network a Clients account or conversation arrived through. A Facebook Page's messages are Messenger's.
func commsProviderMark(_ provider: String) -> NessieMarkName {
  switch provider {
  case "email": .envelope
  case "sms": .sms
  case "facebook": .messenger
  case "instagram": .instagram
  case "whatsapp": .whatsapp
  default: .webChat
  }
}

/// A newsletter's social page, by its network's name.
func socialNetworkMark(_ network: String) -> NessieMarkName {
  network == "email" ? .envelope : NessieMarkName(rawValue: network) ?? .website
}

/// The Google product a capability grants access to (`PRODUCT_FOR_CAPABILITY`), by its id's first part.
func googleCapabilityMark(_ capability: String) -> NessieMarkName? {
  switch capability.split(separator: ".").first ?? "" {
  case "calendar": .googleCalendar
  case "contacts": .contacts
  case "docs": .docs
  case "drive": .drive
  case "gmail": .gmail
  case "meet": .meet
  case "sheets": .sheets
  case "slides": .slides
  default: nil
  }
}

/// A computer's system. Nil for one this app has no mark for.
func systemMark(_ platform: String) -> NessieMarkName? {
  switch platform {
  case "macos": .apple
  case "windows": .windows
  case "linux": .linux
  default: nil
  }
}

/// Who makes a model (`ModelVendorLogo`): the maker's own mark, else one its name gives away. Nil draws its initial.
func modelVendorMark(_ vendor: String, name: String) -> NessieMarkName? {
  let makers: [String: NessieMarkName] = [
    "anthropic": .anthropic, "google": .gemini, "openai": .openaiRings, "xai": .xai, "muse": .muse
  ]
  if let mark = makers[vendor] { return mark }
  let text = name.lowercased()
  let named: [(NessieMarkName, [String])] = [
    (.meta, ["llama", "meta"]), (.github, ["github", "copilot"]), (.aws, ["bedrock", "nova", "aws"]),
    (.microsoft, ["phi", "azure", "microsoft"]), (.cloudflare, ["cloudflare"])
  ]
  return named.first { $0.1.contains(where: text.contains) }?.0
}

/// The provider of a T3 session or model, as the web's `T3ProviderIcon` reads it. An unknown one has no mark.
/// The order matters: a longer name can hold a shorter one.
func t3ProviderMark(_ provider: String) -> NessieMarkName? {
  let key = provider.lowercased()
  let named: [(NessieMarkName, [String])] = [
    (.githubCopilot, ["copilot"]), (.gemini, ["antigravity", "gemini"]), (.claude, ["claude", "anthropic"]),
    (.acp, ["acp"]), (.cursor, ["cursor"]), (.opencode, ["opencode"]),
    (.openai, ["codex", "openai", "gpt"]), (.xai, ["grok", "xai"]), (.muse, ["muse"]), (.kiro, ["kiro"])
  ]
  if let mark = named.first(where: { $0.1.contains(where: key.contains) })?.0 { return mark }
  // Two short names, which other words could contain.
  let short: [String: NessieMarkName] = ["fx": .fx, "pi": .pi]
  return short[String(key.prefix { $0.isLetter })]
}

/// The web's `T3ProviderIcon` as a row draws it, with its terminal and neutral fallbacks.
func t3ProviderLeading(_ provider: String) -> NessieRowLeading {
  if let mark = t3ProviderMark(provider) { return .mark(mark) }
  return .icon(provider.lowercased().contains("terminal") ? .terminal : .bot)
}

/// The provider's name as the web's session composer gives it: the computer's label first.
func t3ProviderName(_ provider: String, label: String) -> String {
  let known = [
    "antigravity": "Antigravity", "codex": "Codex (OpenAI)", "openai": "OpenAI", "claudeAgent": "Claude Code",
    "claude": "Claude Code", "acpRegistry": "ACP Agent", "gemini": "Gemini"
  ]
  return label.isEmpty ? known[provider] ?? provider : label
}
