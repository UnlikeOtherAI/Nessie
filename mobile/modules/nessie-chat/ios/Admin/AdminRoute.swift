import Foundation

/// All Admin & Settings destinations handled natively on iOS, matching `packages/screen-bar/src/admin-pages.ts`.
enum AdminDomain: Equatable {
  case personal, agents, store, apps, computers, automations, organisation, advanced
}

enum AdminSection: Equatable {
  // A1: Personal settings
  case profile, notifications, appearance, homeWidgets, statuses, status(id: String)
  case google, googleAccount(id: String), personalAccounts, personalAccount(id: String)
  // A2: Agents & agent sub-pages
  case agents, newAgent, agent(id: String), agentPublish(id: String), agentMailbox(id: String)
  case agentTodo(agentID: String, todoID: String), agentTodoTemplate(agentID: String, templateID: String)
  case agentHistory(id: String), agentExchange(agentID: String, communicationID: String)
  // A3: Agent Store, Site Agents & Templates
  case agentStore, storeListing(slug: String), storeReview, storeSubmission(versionID: String)
  case siteAgents, newSiteAgent, siteAgent(id: String)
  case templates, template(key: String)
  case newTemplateMember(key: String), templateMember(key: String, memberID: String)
  // A4: Apps, Integrations, Connections & Email
  case apps, app(slug: String), integration(slug: String), settingsConnectApp(slug: String)
  case connections, companyAccount(id: String)
  case emailAddresses, newEmail, emailAccount(id: String)
  // A5: Computers & Sessions
  case computers, personalComputers, computer(id: String)
  case computerSessions, computerSession(executorID: String, sessionID: String)
  // A6: Automations, Triggers, Batch Jobs & Workflows
  case automations, trigger(id: String), newBatch, batch(id: String)
  case newWorkflow, workflowDesigner(id: String)
  // A7: Organisation, People, Teams, Billing, Usage & Phone Numbers
  case overview, organisation, enterprise, teams, team(id: String)
  case people, supervisedConversations(userID: String)
  case billing, billingCycles, billingInvoices, usage
  case phoneNumbers, newPhoneNumber, phoneApplication(id: String)
  case phoneNumber(id: String), teamPhoneNumber(teamID: String, numberID: String)
  // A8: Models, Security & Advanced/Super-Admin
  case models, superModels, modelProfiles
  case security, auditEntry(id: String), program(id: String), personalProgram(id: String)
  case tools, toolDetail(id: String), cloudBrowsers, accessRules, announcements, pricing
  case skills, skill(id: String), skillPage(skillID: String, pageID: String)
  case opsHealth, telemetry, push, debug
  case toolFeedback, feedbackReport(id: String)
  case safeguarding, safeguardingCase(id: String), superUsers
}

struct AdminRoute: Equatable {
  let path: String
  let pathname: String
  let section: AdminSection
  let query: [String: String]
  let isSettings: Bool

  var domain: AdminDomain {
    switch section {
    case .profile, .notifications, .appearance, .homeWidgets, .statuses, .status,
         .google, .googleAccount, .personalAccounts, .personalAccount:
      return .personal
    case .agents, .newAgent, .agent, .agentPublish, .agentMailbox,
         .agentTodo, .agentTodoTemplate, .agentHistory, .agentExchange:
      return .agents
    case .agentStore, .storeListing, .storeReview, .storeSubmission,
         .siteAgents, .newSiteAgent, .siteAgent,
         .templates, .template, .newTemplateMember, .templateMember:
      return .store
    case .apps, .app, .integration, .settingsConnectApp,
         .connections, .companyAccount, .emailAddresses, .newEmail, .emailAccount:
      return .apps
    case .computers, .personalComputers, .computer, .computerSessions, .computerSession:
      return .computers
    case .automations, .trigger, .newBatch, .batch, .newWorkflow, .workflowDesigner:
      return .automations
    case .overview, .organisation, .enterprise, .teams, .team, .people, .supervisedConversations,
         .billing, .billingCycles, .billingInvoices, .usage,
         .phoneNumbers, .newPhoneNumber, .phoneApplication, .phoneNumber, .teamPhoneNumber:
      return .organisation
    case .models, .superModels, .modelProfiles, .security, .auditEntry, .program, .personalProgram,
         .tools, .toolDetail, .cloudBrowsers, .accessRules, .announcements, .pricing,
         .skills, .skill, .skillPage, .opsHealth, .telemetry, .push, .debug,
         .toolFeedback, .feedbackReport, .safeguarding, .safeguardingCase, .superUsers:
      return .advanced
    }
  }

  /// Routes gated behind `User.superAdmin`, matching `NativeAdmin.tsx`'s `restricted` set.
  var isSuperAdminOnly: Bool {
    switch section {
    case .accessRules, .debug, .superModels, .modelProfiles,
         .skills, .skill, .skillPage, .announcements, .push, .cloudBrowsers, .pricing,
         .templates, .template, .newTemplateMember, .templateMember,
         .superUsers, .storeReview, .storeSubmission, .toolFeedback, .feedbackReport,
         .opsHealth, .telemetry:
      return true
    default:
      return false
    }
  }

  /// Denied copy for super-admin-only routes when opened by a regular member.
  var restrictedCopy: (titleKey: String, messageKey: String, detailKey: String?) {
    switch section {
    case .accessRules: return ("operations.rootPages.accessRulesTitle", "common.superAdminAccessRequired", nil)
    case .debug: return ("operations.adminPages.sessionDebug", "common.superAdminAccessRequired", nil)
    case .superModels: return ("aiModels.plan.title", "common.superAdminAccessRequired", nil)
    case .modelProfiles: return ("aiModels.profiles.title", "aiModels.profiles.refused", nil)
    case .skills, .skill, .skillPage:
      return ("platformSkills.title", "platformSkills.deniedTitle", "platformSkills.denied")
    case .announcements: return ("announcements.title", "common.superAdminAccessRequired", nil)
    case .push: return ("settings.push.title", "common.superAdminAccessRequired", nil)
    case .cloudBrowsers: return ("browserCloud.platform.title", "common.superAdminAccessRequired", nil)
    case .pricing: return ("opsBudget.pricing.title", "common.superAdminAccessRequired", nil)
    case .toolFeedback, .feedbackReport: return ("toolFeedback.title", "toolFeedback.superusersOnly", nil)
    case .opsHealth: return ("operations.health.title", "common.superAdminAccessRequired", nil)
    case .telemetry: return ("operations.telemetry.title", "common.superAdminAccessRequired", nil)
    case .templates, .template, .newTemplateMember, .templateMember:
      return ("agentStore.templates.title", "agentStore.templates.notSuperUser", nil)
    case .storeReview, .storeSubmission:
      return ("agentStore.review.title", "agentStore.review.notReviewer", nil)
    default:
      return ("shell.adminNav.adminNavigation.items.superUsers", "common.superAdminAccessRequired", nil)
    }
  }

  init?(path: String) {
    let pathname = ChatPath.pathname(path)
    guard pathname.hasPrefix("/admin/") || pathname.hasPrefix("/settings/") else { return nil }
    let parts = ChatPath.parts(path)
    var query: [String: String] = [:]
    if let components = URLComponents(string: "https://internal.invalid" + path) {
      for item in components.queryItems ?? [] {
        if let value = item.value { query[item.name] = value }
      }
    }
    guard let section = Self.match(parts: parts) else { return nil }
    self.path = path
    self.pathname = pathname
    self.section = section
    self.query = query
    self.isSettings = pathname.hasPrefix("/settings/")
  }

  private static func decoded(_ part: String) -> String {
    part.removingPercentEncoding ?? part
  }

  private static func match(parts: [String]) -> AdminSection? {
    if parts.first == "settings" { return matchSettings(parts) }
    guard parts.first == "admin", parts.count >= 2 else { return nil }
    switch parts[1] {
    case "personal": return matchPersonal(parts)
    case "agents": return matchAgents(parts)
    case "site-agents": return matchSiteAgents(parts)
    case "agent-store": return parts.count == 2 ? .agentStore
      : parts.count == 3 ? .storeListing(slug: decoded(parts[2])) : nil
    case "apps": return matchApps(parts)
    case "computers": return matchComputers(parts)
    case "automations": return matchAutomations(parts)
    case "people": return matchPeople(parts)
    case "teams": return matchTeams(parts)
    case "phone-numbers": return matchPhoneNumbers(parts)
    case "email-addresses": return matchEmailAddresses(parts)
    case "connections": return parts.count == 2 ? .connections
      : parts.count == 3 ? .companyAccount(id: decoded(parts[2])) : nil
    case "billing": return matchBilling(parts)
    case "security": return matchSecurity(parts)
    case "advanced": return matchAdvanced(parts)
    case "overview": return parts.count == 2 ? .overview : nil
    case "organisation": return parts.count == 2 ? .organisation : nil
    case "enterprise": return parts.count == 2 ? .enterprise : nil
    case "models": return parts.count == 2 ? .models : nil
    case "usage": return parts.count == 2 ? .usage : nil
    default: return nil
    }
  }

  private static func matchSettings(_ parts: [String]) -> AdminSection? {
    guard parts.count >= 2 else { return nil }
    switch parts[1] {
    case "profile": return parts.count == 2 ? .profile : nil
    case "notifications": return parts.count == 2 ? .notifications : nil
    case "appearance": return parts.count == 2 ? .appearance : nil
    case "home-widgets": return parts.count == 2 ? .homeWidgets : nil
    case "status": return parts.count == 2 ? .statuses : parts.count == 3 ? .status(id: decoded(parts[2])) : nil
    case "google": return parts.count == 2 ? .google : parts.count == 3 ? .googleAccount(id: decoded(parts[2])) : nil
    case "accounts": return parts.count == 2 ? .personalAccounts
      : parts.count == 3 ? .personalAccount(id: decoded(parts[2])) : nil
    case "computers": return parts.count == 2 ? .personalComputers : nil
    case "apps": return parts.count == 3 ? .settingsConnectApp(slug: decoded(parts[2])) : nil
    case "security":
      if parts.count == 2 { return .security }
      if parts.count == 4, parts[2] == "programs" { return .personalProgram(id: decoded(parts[3])) }
      return nil
    default: return nil
    }
  }

  private static func matchPersonal(_ parts: [String]) -> AdminSection? {
    guard parts.count >= 3 else { return nil }
    switch parts[2] {
    case "profile": return parts.count == 3 ? .profile : nil
    case "notifications": return parts.count == 3 ? .notifications : nil
    case "appearance": return parts.count == 3 ? .appearance : nil
    case "status": return parts.count == 3 ? .statuses : parts.count == 4 ? .status(id: decoded(parts[3])) : nil
    case "google": return parts.count == 3 ? .google : parts.count == 4 ? .googleAccount(id: decoded(parts[3])) : nil
    case "accounts": return parts.count == 3 ? .personalAccounts
      : parts.count == 4 ? .personalAccount(id: decoded(parts[3])) : nil
    case "computers": return parts.count == 3 ? .personalComputers : nil
    case "security":
      return parts.count == 5 && parts[3] == "programs" ? .personalProgram(id: decoded(parts[4])) : nil
    default: return nil
    }
  }

  private static func matchAgents(_ parts: [String]) -> AdminSection? {
    if parts.count == 2 { return .agents }
    if parts.count == 3 { return parts[2] == "new" ? .newAgent : .agent(id: decoded(parts[2])) }
    let id = decoded(parts[2])
    if parts.count == 4 {
      switch parts[3] {
      case "publish": return .agentPublish(id: id)
      case "mailbox": return .agentMailbox(id: id)
      case "communications": return .agentHistory(id: id)
      default: return nil
      }
    }
    if parts.count == 5 {
      switch parts[3] {
      case "todos": return .agentTodo(agentID: id, todoID: decoded(parts[4]))
      case "todo-templates": return .agentTodoTemplate(agentID: id, templateID: decoded(parts[4]))
      case "communications": return .agentExchange(agentID: id, communicationID: decoded(parts[4]))
      default: return nil
      }
    }
    return nil
  }

  private static func matchSiteAgents(_ parts: [String]) -> AdminSection? {
    if parts.count == 2 { return .siteAgents }
    if parts.count == 3 { return parts[2] == "new" ? .newSiteAgent : .siteAgent(id: decoded(parts[2])) }
    return nil
  }

  private static func matchApps(_ parts: [String]) -> AdminSection? {
    if parts.count == 2 { return .apps }
    if parts.count == 3 { return .app(slug: decoded(parts[2])) }
    if parts.count == 4, parts[2] == "integrations" { return .integration(slug: decoded(parts[3])) }
    return nil
  }

  private static func matchComputers(_ parts: [String]) -> AdminSection? {
    if parts.count == 2 { return .computers }
    if parts.count == 3 { return parts[2] == "sessions" ? .computerSessions : .computer(id: decoded(parts[2])) }
    if parts.count == 5, parts[3] == "sessions" {
      return .computerSession(executorID: decoded(parts[2]), sessionID: decoded(parts[4]))
    }
    return nil
  }

  private static func matchAutomations(_ parts: [String]) -> AdminSection? {
    if parts.count == 2 { return .automations }
    if parts.count == 4, parts[2] == "triggers" { return .trigger(id: decoded(parts[3])) }
    if parts.count == 4, parts[2] == "batch-jobs" {
      return parts[3] == "new" ? .newBatch : .batch(id: decoded(parts[3]))
    }
    if parts[2] == "workflows", parts.count >= 4, parts[3] == "designer" {
      if parts.count == 4 { return .newWorkflow }
      if parts.count == 5 { return .workflowDesigner(id: decoded(parts[4])) }
    }
    return nil
  }

  private static func matchPeople(_ parts: [String]) -> AdminSection? {
    if parts.count == 2 { return .people }
    if parts.count == 4, parts[3] == "conversations" { return .supervisedConversations(userID: decoded(parts[2])) }
    return nil
  }

  private static func matchTeams(_ parts: [String]) -> AdminSection? {
    if parts.count == 2 { return .teams }
    if parts.count == 3 { return .team(id: decoded(parts[2])) }
    if parts.count == 5, parts[3] == "phone-numbers" {
      return .teamPhoneNumber(teamID: decoded(parts[2]), numberID: decoded(parts[4]))
    }
    return nil
  }

  private static func matchPhoneNumbers(_ parts: [String]) -> AdminSection? {
    if parts.count == 2 { return .phoneNumbers }
    if parts.count == 3 { return parts[2] == "new" ? .newPhoneNumber : .phoneNumber(id: decoded(parts[2])) }
    if parts.count == 4, parts[2] == "applications" { return .phoneApplication(id: decoded(parts[3])) }
    return nil
  }

  private static func matchEmailAddresses(_ parts: [String]) -> AdminSection? {
    if parts.count == 2 { return .emailAddresses }
    if parts.count == 3 { return parts[2] == "new" ? .newEmail : .emailAccount(id: decoded(parts[2])) }
    return nil
  }

  private static func matchBilling(_ parts: [String]) -> AdminSection? {
    if parts.count == 2 { return .billing }
    if parts.count == 3 {
      if parts[2] == "cycles" { return .billingCycles }
      if parts[2] == "invoices" { return .billingInvoices }
    }
    return nil
  }

  private static func matchSecurity(_ parts: [String]) -> AdminSection? {
    if parts.count == 2 { return .security }
    if parts.count == 4, parts[2] == "audit" { return .auditEntry(id: decoded(parts[3])) }
    if parts.count == 4, parts[2] == "programs" { return .program(id: decoded(parts[3])) }
    return nil
  }

  private static func matchAdvanced(_ parts: [String]) -> AdminSection? {
    guard parts.count >= 3 else { return nil }
    switch parts[2] {
    case "tools": return parts.count == 3 ? .tools : parts.count == 4 ? .toolDetail(id: decoded(parts[3])) : nil
    case "browsers": return parts.count == 3 ? .cloudBrowsers : nil
    case "super-users": return parts.count == 3 ? .superUsers : nil
    case "access-rules": return parts.count == 3 ? .accessRules : nil
    case "announcements": return parts.count == 3 ? .announcements : nil
    case "pricing": return parts.count == 3 ? .pricing : nil
    case "models": return parts.count == 3 ? .superModels : nil
    case "model-profiles": return parts.count == 3 ? .modelProfiles : nil
    case "telemetry": return parts.count == 3 ? .telemetry : nil
    case "health": return parts.count == 3 ? .opsHealth : nil
    case "push": return parts.count == 3 ? .push : nil
    case "debug": return parts.count == 3 ? .debug : nil
    case "skills":
      if parts.count == 3 { return .skills }
      if parts.count == 4 { return .skill(id: decoded(parts[3])) }
      if parts.count == 6, parts[4] == "pages" { return .skillPage(skillID: decoded(parts[3]), pageID: decoded(parts[5])) }
      return nil
    case "tool-feedback":
      return parts.count == 3 ? .toolFeedback : parts.count == 4 ? .feedbackReport(id: decoded(parts[3])) : nil
    case "agent-store-review":
      return parts.count == 3 ? .storeReview : parts.count == 4 ? .storeSubmission(versionID: decoded(parts[3])) : nil
    case "safeguarding":
      return parts.count == 3 ? .safeguarding : parts.count == 4 ? .safeguardingCase(id: decoded(parts[3])) : nil
    case "agent-templates":
      if parts.count == 3 { return .templates }
      if parts.count == 4 { return .template(key: decoded(parts[3])) }
      if parts.count == 5, parts[4] == "add-agent" { return .newTemplateMember(key: decoded(parts[3])) }
      if parts.count == 6, parts[4] == "agents" {
        return .templateMember(key: decoded(parts[3]), memberID: decoded(parts[5]))
      }
      return nil
    default: return nil
    }
  }
}
