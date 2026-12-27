import Foundation
import NessieChat
import NessieComputerLink
import NessieKelpieHost

/// Billing access notice derivation, language syncing, and per-person device cleanup.
enum BillingAccessRules {
  struct BillingNews {
    let kind, title, body: String
    let extra, action, deadline: String?
    let dismissible: Bool
    let covers: [String]
    let dismissKey: String
  }

  static func billingNews(from state: JSONValue) -> BillingNews? {
    let allowed = state["access"]["allowed"].boolValue ?? true
    let status = state["access"]["status"].text
    let deadline = state["access"]["deadline"].stringValue
    let manager = state["can_manage_billing"].boolValue == true
    let reason = state["manager_reason"].stringValue
    let creditsOK = state["consumables"]["available"].boolValue != false
    let orgID = state["subject"]["organisation_id"].text
    let userID = state["subject"]["user_id"].text

    func make(
      _ kind: String, _ title: String, _ body: String, _ action: String?, _ extra: String? = nil
    ) -> BillingNews {
      let dismissible = kind == "trial" || kind == "credits" || (kind == "deadline" && action == nil)
      var covers: [String] = []
      if kind == "credits" || extra == "creditsAlso" { covers.append("credits_exhausted") }
      if kind == "deadline", action != nil, reason == "card_expired" || reason == "payment_action_required" {
        covers.append(reason ?? "")
      }
      let comps = Calendar.current.dateComponents([.year, .month, .day], from: Date())
      let day = kind == "credits" ? "" : "\(comps.year ?? 0)-\(comps.month ?? 0)-\(comps.day ?? 0)"
      return BillingNews(
        kind: kind, title: title, body: body, extra: extra, action: action, deadline: deadline,
        dismissible: dismissible, covers: covers, dismissKey: "\(orgID):\(userID):\(kind):\(day)"
      )
    }

    if !allowed {
      if !manager { return make("paused", "pausedTitle", "memberPausedBody", nil) }
      if reason == "transition_ended" { return make("paused", "trialEndedTitle", "trialEndedBody", "setUpBilling") }
      if reason == "setup_required" { return make("paused", "setupTitle", "setupBody", "setUpBilling") }
      if reason == "card_expired" {
        return make("paused", "cardExpiredTitle", "cardExpiredPausedBody", "updatePayment")
      }
      if reason == "payment_action_required" {
        return make("paused", "confirmTitle", "confirmPausedBody", "approvePayment")
      }
      return make("paused", "pausedTitle", "pausedBody", "goToBilling")
    }
    let extra = creditsOK ? nil : "creditsAlso"
    if status == "renewal_grace" {
      if !manager { return make("deadline", "memberDeadlineTitle", "memberDeadlineBody", nil) }
      if reason == "card_expired" {
        return make("deadline", "cardExpiredTitle", "cardExpiredBody", "updatePayment", extra)
      }
      if reason == "payment_action_required" {
        return make("deadline", "confirmTitle", "confirmBody", "approvePayment", extra)
      }
      return make("deadline", "renewalTitle", "renewalBody", "goToBilling", extra)
    }
    if status == "transition" && manager { return make("trial", "trialTitle", "trialBody", "setUpBilling", extra) }
    if creditsOK { return nil }
    return manager
      ? make("credits", "creditsTitle", "creditsBody", "addCredits")
      : make("credits", "creditsTitle", "memberCreditsBody", nil)
  }

  static func encodeAccessNotice(_ news: BillingNews, appStore: Bool) -> String {
    let elsewhere = news.action != nil && appStore
    let body: [String]
    if elsewhere {
      body = news.kind == "paused" ? ["appStore", "workSaved"] : ["appStore"]
    } else {
      body = news.extra.map { [news.body, $0] } ?? [news.body]
    }
    let covers = (elsewhere && news.kind != "credits")
      ? news.covers.filter { $0 != "credits_exhausted" } : news.covers
    var dict: [String: Any] = [
      "title": news.title, "body": body, "dismissible": news.dismissible, "covers": covers,
    ]
    if elsewhere {
      dict["action"] = "viewBilling"
    } else if let action = news.action {
      dict["action"] = action
    } else {
      dict["action"] = NSNull()
    }
    dict["deadline"] = news.deadline ?? NSNull()
    return JSONStringify.object(dict)
  }
}

extension AccessAnnouncementsService {
  // MARK: - Session & People Cleanup

  public func onSessionChange(_ change: SessionStore.Change, silencePush: @escaping () -> Void) {
    let beforeID = change.previous.session?.me.userID
    switch change.next {
    case .signedIn(let signed):
      openedSessionOnce = true
      let uid = signed.me.userID
      if uid != beforeID { recordPersonArrived(uid) }
      applyUserLanguagePreference()
    case .signedOut, .refused:
      if beforeID != nil || !openedSessionOnce {
        if !persistence.peopleHere.isEmpty { silencePush() }
      }
      if let beforeID {
        forgetPerson(beforeID)
      } else if case .signedOut = change.next {
        Task { [weak self] in await self?.sweepRemovedPeople() }
      } else if !openedSessionOnce, let last = persistence.peopleHere.first {
        forgetPerson(last)
      }
    default:
      break
    }
  }

  public func forgetPerson(_ userID: String) {
    Task { [weak self] in
      guard let self, self.store.session?.me.userID != userID else { return }
      PushService.dismissDeliveredNotifications()
      self.persistence.forgetBillingDismissed(userID: userID)
      try? NessieChatHost.forgetPerson(userID: userID)
      try? EarlierPage.removeFolders()
      let rest = self.persistence.peopleHere.filter { $0 != userID }
      self.persistence.peopleHere = rest
      if rest.isEmpty {
        await ComputerLink().forget()
      }
    }
  }

  private func recordPersonArrived(_ userID: String) {
    let others = persistence.peopleHere.filter { $0 != userID }
    persistence.peopleHere = [userID] + others
    if !others.isEmpty {
      Task { [weak self] in await self?.sweepRemovedPeople() }
    }
  }

  private func sweepRemovedPeople() async {
    let tracked = persistence.peopleHere
    guard !tracked.isEmpty else { return }
    let present = Set((await store.accounts()).map(\.userID))
    for uid in tracked where !present.contains(uid) && store.session?.me.userID != uid {
      forgetPerson(uid)
    }
  }

  // MARK: - Language Management

  public var pendingLanguage: String? { stagedLanguage }

  public func stageLanguageOnSignOut(_ locale: String) {
    let normalized = CopyStore.normalizeLocale(locale)
    stagedLanguage = normalized
    persistence.savedLanguage = normalized
    copy.setLocale(normalized)
    onLocaleChanged?(normalized)
  }

  public func chooseLanguage(_ locale: String) async throws {
    let normalized = CopyStore.normalizeLocale(locale)
    let previous = copy.currentLocale
    guard normalized != previous else { return }
    stagedLanguage = nil
    persistence.savedLanguage = normalized
    languageTurn += 1
    let turn = languageTurn
    choosingLanguage = normalized
    copy.setLocale(normalized)
    onLocaleChanged?(normalized)
    do {
      try await saveLanguageToServer(normalized)
    } catch {
      if turn == languageTurn {
        copy.setLocale(previous)
        persistence.savedLanguage = previous
        onLocaleChanged?(previous)
      }
      throw error
    }
    if turn == languageTurn { choosingLanguage = nil }
  }

  func applyUserLanguagePreference() {
    guard choosingLanguage == nil, stagedLanguage == nil,
          let saved = store.session?.me.preferredLanguage, !saved.isEmpty else { return }
    let normalized = CopyStore.normalizeLocale(saved)
    guard normalized != copy.currentLocale else { return }
    copy.setLocale(normalized)
    persistence.savedLanguage = normalized
    onLocaleChanged?(normalized)
  }

  func settleStagedLanguage() {
    guard let staged = stagedLanguage, choosingLanguage == nil, let me = store.session?.me else { return }
    copy.setLocale(staged)
    onLocaleChanged?(staged)
    if me.preferredLanguage == staged {
      stagedLanguage = nil
      return
    }
    languageTurn += 1
    let turn = languageTurn
    choosingLanguage = staged
    Task { [weak self] in
      guard let self else { return }
      do {
        try await self.saveLanguageToServer(staged)
        if self.stagedLanguage == staged { self.stagedLanguage = nil }
      } catch {
        // Retries on next foreground
      }
      if self.languageTurn == turn { self.choosingLanguage = nil }
    }
  }

  private func saveLanguageToServer(_ locale: String) async throws {
    if store.session?.me.providerType == "uoa" {
      let outcome = await store.saveLocale(locale)
      guard case .signedIn(let signed) = outcome, signed.me.preferredLanguage == locale else {
        throw APIFailure(status: 500, code: "LANGUAGE_SAVE_FAILED", retryAfter: nil)
      }
    } else {
      try await store.savePreferences(["language": locale])
    }
  }
}
