import Foundation

/// What a person may set on an agent before it is sent anywhere.
struct AdminAgentDraft: Equatable {
  var name = ""
  var role = ""
  var instructions = ""
  var style = ""
  var model = AdminAgentModelKey()
  /// The own plan its owner said everyone who talks to this agent may use. Being offered it is no yes.
  var lent: AdminAgentModelKey?
  var effort = AdminAgentEffort.medium.rawValue
  var context = "standard"
  var thinking = AdminAgentThinking.standard
  var voice = ""
  var todos = false
  var shared = true
  var tools: [String: Bool] = [:]

  init() {}

  /// What an agent has now. Its instructions live in its documents, once those can be read.
  init(_ agent: AdminAgentRecord, documents: ChatValue, model: AdminAgentModelKey) {
    let value = agent.value
    func document(_ role: String) -> String? {
      documents["coreDocuments"].items.first { $0["role"].text == role }?["markdown"].text
    }
    name = agent.name
    role = agent.role
    instructions = document("identity") ?? value["systemPrompt"].text
    style = document("working_rules") ?? value["speakingStyle"].text
    self.model = model
    effort = value["effort"].text.isEmpty ? effort : value["effort"].text
    context = agent.builtIn || value["contextStrategy"].text.isEmpty ? context : value["contextStrategy"].text
    thinking = AdminAgentThinking(rawValue: value["thinking"].text) ?? .standard
    voice = value["voiceName"].text
    todos = agent.todosEnabled
    shared = !agent.isPrivate
    tools = AdminAgentToolPolicy.of(value["toolPolicy"])
  }

  var started: Bool { !name.agentTrimmed.isEmpty || !instructions.agentTrimmed.isEmpty }
}

/// One thing that saves by itself on an agent's page.
enum AdminAgentSetting: CaseIterable {
  case name, role, instructions, style, model, effort, context, voice, thinking

  /// Words somebody typed, which a refused save leaves on the page to be copied.
  var isLongText: Bool { self == .instructions || self == .style }

  /// The setting as the assistant's proposal names it.
  var label: String {
    switch self {
    case .name: return adminText("agentPage.proposal.fields.name")
    case .role: return adminText("agentPage.proposal.fields.role")
    case .instructions: return adminText("agentPage.proposal.fields.systemPrompt")
    case .style: return adminText("agentPage.proposal.fields.speakingStyle")
    case .model: return adminText("agentPage.proposal.fields.model")
    case .effort, .thinking: return adminText("agentPage.proposal.fields.effort")
    case .context: return adminText("agentPage.proposal.fields.contextStrategy")
    case .voice: return adminText("agentPage.proposal.fields.voiceName")
    }
  }

  func copy(from source: AdminAgentDraft, to target: inout AdminAgentDraft) {
    switch self {
    case .name: target.name = source.name
    case .role: target.role = source.role
    case .instructions: target.instructions = source.instructions
    case .style: target.style = source.style
    case .model:
      target.model = source.model
      target.lent = source.lent
    case .effort: target.effort = source.effort
    case .context: target.context = source.context
    case .voice: target.voice = source.voice
    case .thinking: target.thinking = source.thinking
    }
  }

  func differs(_ one: AdminAgentDraft, _ other: AdminAgentDraft) -> Bool {
    var changed = other
    copy(from: one, to: &changed)
    return changed != other
  }

  /// The setting in the body of an update. A model has words of its own.
  func write(_ draft: AdminAgentDraft, into body: inout [String: Any]) {
    switch self {
    case .name: body["name"] = draft.name
    case .role: body["role"] = draft.role
    case .instructions: body["systemPrompt"] = draft.instructions
    case .style: body["speakingStyle"] = draft.style.isEmpty ? NSNull() as Any : draft.style as Any
    case .model: break
    case .effort: body["effort"] = draft.effort
    case .context: body["contextStrategy"] = draft.context
    case .voice: body["voiceName"] = draft.voice.isEmpty ? NSNull() as Any : draft.voice as Any
    case .thinking: body["thinking"] = draft.thinking.wire
    }
  }
}

extension AdminAgentThinking {
  /// The usual amount is stored as nothing at all.
  var wire: Any { self == .standard ? NSNull() as Any : rawValue as Any }
}

extension String {
  var agentTrimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

/// How hard a person's own model thinks.
enum AdminAgentEffort: String, CaseIterable {
  case none, low, medium, high, xhigh, max

  var name: String {
    switch self {
    case .none: return adminText("agentPage.config.efforts.none")
    case .low: return adminText("agentPage.config.efforts.low")
    case .medium: return adminText("agentPage.config.efforts.medium")
    case .high: return adminText("agentPage.config.efforts.high")
    case .xhigh: return adminText("agentPage.config.efforts.ultra")
    case .max: return adminText("agentPage.config.efforts.max")
    }
  }

  var hint: String {
    switch self {
    case .none: return adminText("agentPage.config.effortHints.none")
    case .low: return adminText("agentPage.config.effortHints.low")
    case .medium: return adminText("agentPage.config.effortHints.medium")
    case .high: return adminText("agentPage.config.effortHints.high")
    case .xhigh: return adminText("agentPage.config.effortHints.ultra")
    case .max: return adminText("agentPage.config.effortHints.max")
    }
  }
}

/// Ready-made ways of speaking. The text is what the agent is told, so it is the same in every language.
enum AdminAgentStyle: String, CaseIterable {
  case warm, direct, formal, playful, patient

  static let limit = 600

  var name: String {
    switch self {
    case .warm: return adminText("agents.designer.speech.presets.warm")
    case .direct: return adminText("agents.designer.speech.presets.direct")
    case .formal: return adminText("agents.designer.speech.presets.formal")
    case .playful: return adminText("agents.designer.speech.presets.playful")
    case .patient: return adminText("agents.designer.speech.presets.patient")
    }
  }

  var text: String {
    switch self {
    case .warm:
      return "Talk like a friendly colleague: plain language, contractions, the odd aside. "
        + "Warm without being gushing, and never formal for the sake of it."
    case .direct:
      return "Answer first, in as few words as the question deserves. "
        + "No preamble, no restating the question, no closing offers of further help."
    case .formal:
      return "Write in full, measured sentences and precise wording. No slang, no contractions, no jokes. "
        + "Say plainly when something is uncertain."
    case .playful:
      return "Keep it light — a bit of wit and personality is welcome. "
        + "Never let a joke get in the way of the answer, and drop it entirely when the subject is serious."
    case .patient:
      return "Assume the person is new to this. Explain the reasoning as well as the answer, "
        + "define terms the first time they appear, and offer the next step."
    }
  }

  static func matching(_ text: String) -> AdminAgentStyle? { allCases.first { $0.text == text.agentTrimmed } }
}

/// The voices a call can be spoken in, with what each provider says about them.
enum AdminAgentVoices {
  static let fish = [
    "Clara", "Nora", "Owen", "Marco", "Milo", "Jonah", "Harper", "Patricia", "Maddie", "Ethan", "Tyler", "Brianna",
  ]
  static let described: [(name: String, about: String)] = [
    ("marin", "Natural and conversational. The default."), ("cedar", "Calm, grounded, and steady."),
    ("pearl", "Warm and natural."), ("quartz", "Clear and natural."), ("ripple", "Light and brisk."),
    ("halo", "Measured and polite."), ("vesper", "Calm and assured."), ("willow", "Warm and fluent."),
    ("stone", "Steady and concise."), ("gleam", "Bright and friendly."), ("meridian", "Balanced and articulate."),
    ("sage", "Clear, measured, and thoughtful."), ("coral", "Warm, expressive, and approachable."),
    ("ash", "Direct, crisp, and focused."), ("verse", "Bright, lively, and articulate."),
    ("ballad", "Soft, gentle, and unhurried."), ("alloy", "Neutral and even across topics."),
    ("echo", "Deep, calm, and resonant."), ("shimmer", "Light, clear, and upbeat."),
    ("Charon", "Low and even. The default."), ("Puck", "Brighter and quicker."), ("Kore", "Warm, unhurried."),
    ("Fenrir", "Deep, deliberate."), ("Aoede", "Light and airy."), ("Leda", "Soft, close."),
    ("Orus", "Firm and clear."), ("Zephyr", "Crisp and energetic."),
  ]
}
