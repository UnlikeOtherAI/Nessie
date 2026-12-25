import Foundation

private let primary = AccountSlot.original
private let second = "00000000000000ab"
private let red = TeamTarget(organizationId: "org-red", teamId: "red")
private let blue = TeamTarget(organizationId: "org-blue", teamId: "blue")

@main
struct SessionAuthorityCheck {
  static func main() async throws {
    try checkWire()
    try await checkRotation()
    try await checkSharedRenewal()
    try await checkRefusals()
    try await checkLostAnswers()
    try await checkUnstoredRotation()
    try await checkAccounts()
    try await checkLanguage()
    try await checkSignOut()
    try await checkProofForOneTeam()
    try await checkProviderSwitch()
    try await checkLocalSwitch()
    try await checkTransport(CommandLine.arguments[1])
    try await SecretChecks.run()
    print("SessionAuthority passed rotation, renewal, refusal, replay, account, team and secret checks.")
  }

  /// A phone signed in to the red team with `cred-1` and `bearer-1`.
  static func signedIn() async throws -> Phone {
    let phone = try Phone([primary: "cred-0"])
    phone.server.answers { _, _ in try reply(200, session("bearer-1"), cookies: ["nessie_refresh=cred-1"]) }
    let outcome = await phone.authority.restore(nil)
    precondition(outcome.session?.token == "bearer-1" && phone.store.held == [primary: "cred-1"])
    phone.journal.clear()
    return phone
  }

  static func checkWire() throws {
    let expires = "Expires=Wed, 21 Oct 2026 07:28:00 GMT"
    let header = "nessie_refresh=one; \(expires); HttpOnly, nessie_refresh_\(second)=two; Path=/api/auth"
    precondition(SetCookie.split(header).count == 2)
    precondition(SetCookie.change(of: primary, in: header) == .replaced("one"))
    precondition(SetCookie.change(of: slot(second), in: header) == .replaced("two"))
    precondition(SetCookie.change(of: slot("00000000000000cd"), in: header) == nil)
    precondition(SetCookie.change(of: primary, in: "nessie_refresh=one, nessie_refresh=; Max-Age=0") == .cleared)
    precondition(SetCookie.change(of: primary, in: "nessie_refresh=gone; Max-Age=0; \(expires)") == .cleared)
    precondition(SetCookie.change(of: primary, in: nil) == nil)

    let refused = ["http://api.test", "https://a:b@api.test", "https://api.test/x", "https://api.test?x=1",
                   "api.test", ""]
    for bad in refused {
      do {
        _ = try SessionOrigins(api: bad, admin: "https://app.test")
        preconditionFailure("Accepted " + bad)
      } catch let failure as SessionFailure { precondition(failure.code == "INVALID_ORIGIN") }
    }
    for good in ["https://api.test", "https://api.test/", "http://localhost:5454", "http://127.0.0.1:5454"] {
      _ = try SessionOrigins(api: good, admin: "https://app.test")
    }
    for bad in ["", "00000000000000AB", "00000000000000a", "0000000000000000a", "..", "last"] {
      precondition(AccountSlot(name: bad) == nil)
    }
    let minted = AccountSlot.minted()
    precondition(minted.name.flatMap(AccountSlot.init(name:)) == minted)

    let json = try SessionOutcome.unavailable(status: nil, retryAfter: 9).json()
    let fields = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any]
    precondition(fields?["kind"] as? String == "unavailable" && fields?["status"] is NSNull
      && fields?["retryAfterSeconds"] as? Int == 9)
  }

  static func checkRotation() async throws {
    let phone = try await signedIn()
    let before = await phone.authority.current?.generation
    phone.server.answers { _, _ in try reply(200, session("bearer-2"), cookies: ["nessie_refresh=cred-2"]) }
    let renewed = await phone.authority.renew("bearer-1")
    phone.journal.add("returned")
    precondition(renewed == "bearer-2" && phone.journal.all == ["POST /api/auth/refresh", "store cred-2", "returned"],
                 "The next credential is stored before its bearer is used")
    let request = phone.server.requests[0]
    precondition(request.header("Cookie") == "nessie_refresh=cred-1" && request.header("Authorization").isEmpty)
    precondition(request.header("x-nessie-session-client") == "native-ios")
    precondition(request.header("Origin") == "https://app.test")
    precondition(request.header("x-nessie-account-slot").isEmpty && !request.httpShouldHandleCookies)
    let after = await phone.authority.current?.generation
    precondition(before != nil && before == after, "A renewal keeps the generation")
    precondition(phone.events.all.compactMap(\.session?.token) == ["bearer-2"], "JavaScript hears a native renewal")

    // A renewal that lands on another team never lends its bearer to the old team's request.
    phone.server.answers { _, _ in
      try reply(200, session("bearer-3", team: "blue"), cookies: ["nessie_refresh=cred-3"])
    }
    let foreign = await phone.authority.renew("bearer-2")
    let moved = await phone.authority.current
    precondition(foreign == nil && moved?.token == "bearer-3" && moved?.generation != after)
    precondition(phone.events.all.last?.session?.scope.team == "blue")
    let unknown = await phone.authority.renew("somebody-else")
    precondition(unknown == nil && !phone.authority.issued("somebody-else") && phone.authority.issued("bearer-1"))
  }

  static func checkSharedRenewal() async throws {
    let phone = try await signedIn()
    phone.server.answers { _, _ in
      try await Task.sleep(for: .milliseconds(50))
      return try reply(200, session("bearer-2"), cookies: ["nessie_refresh=cred-2"])
    }
    let authority = phone.authority
    // The first caller leaves at once. The rotation it started belongs to everybody.
    let leaving = Task { await authority.renew("bearer-1") }
    leaving.cancel()
    let bearers = await withTaskGroup(of: String?.self) { group in
      for _ in 0..<12 { group.addTask { await authority.renew("bearer-1") } }
      group.addTask { await authority.restore(nil).session?.token }
      return await group.reduce(into: [String?]()) { $0.append($1) }
    }
    _ = await leaving.value
    precondition(bearers.allSatisfy { $0 == "bearer-2" } && phone.server.requests.count == 1,
                 "Simultaneous refusals share one rotation")
    let late = await authority.renew("bearer-1")
    precondition(late == "bearer-2" && phone.server.requests.count == 1, "A newer bearer needs no request")
  }

  static func checkRefusals() async throws {
    var phone = try await signedIn()
    phone.server.answers { _, _ in try refusal(503, "SSO_REFRESH_UNAVAILABLE") }
    var outcome = await phone.authority.restore(nil)
    precondition(outcome == .unavailable(status: 503, retryAfter: nil) && phone.store.held == [primary: "cred-1"])
    precondition(phone.server.requests.count == 1 && phone.events.all.isEmpty)

    // The server rotates first and can still fail afterwards.
    phone.server.answers { _, _ in try refusal(503, "UOA_UNAVAILABLE", cookies: ["nessie_refresh=cred-2"]) }
    outcome = await phone.authority.restore(nil)
    precondition(outcome == .unavailable(status: 503, retryAfter: nil) && phone.store.held == [primary: "cred-2"])

    phone.server.answers { _, _ in try refusal(403, "SSO_TEAM_REAUTH_REQUIRED", cookies: ["nessie_refresh=cred-3"]) }
    outcome = await phone.authority.restore(nil)
    precondition(outcome == .reauthorise(code: "SSO_TEAM_REAUTH_REQUIRED", target: nil))
    precondition(phone.store.held == [primary: "cred-3"])

    phone.server.answers { _, count in
      if count == 1 { return try refusal(429, "RATE_LIMITED", retryAfter: "30") }
      return try reply(200, session("bearer-9"), cookies: ["nessie_refresh=cred-9"])
    }
    outcome = await phone.authority.restore(nil)
    precondition(outcome == .unavailable(status: 429, retryAfter: 30))
    phone.clock.advance(10)
    outcome = await phone.authority.restore(nil)
    precondition(outcome == .unavailable(status: 429, retryAfter: 20) && phone.server.requests.count == 1,
                 "A limited slot is not tried early")
    phone.clock.advance(21)
    outcome = await phone.authority.restore(nil)
    precondition(outcome.session?.token == "bearer-9")

    phone = try await signedIn()
    phone.server.answers { _, _ in try refusal(401, "REFRESH_INVALID", cookies: ["nessie_refresh=; Max-Age=0"]) }
    let renewed = await phone.authority.renew("bearer-1")
    precondition(renewed == nil && phone.store.held.isEmpty)
    precondition(phone.events.all == [.signedOut(code: "REFRESH_INVALID")])
    outcome = await phone.authority.restore(nil)
    precondition(outcome == .signedOut(code: nil) && phone.server.requests.count == 1)
  }

  static func checkLostAnswers() async throws {
    let phone = try await signedIn()
    phone.server.answers { _, count in
      if count == 1 { throw TransportFailure.lost }
      if count == 2 { return try reply(502) }
      return try reply(200, session("bearer-2"), cookies: ["nessie_refresh=cred-2"])
    }
    let renewed = await phone.authority.renew("bearer-1")
    precondition(renewed == "bearer-2" && phone.server.requests.count == 3)
    precondition(phone.server.requests.allSatisfy { $0.header("Cookie") == "nessie_refresh=cred-1" },
                 "A lost rotation is asked for again with the same credential")

    phone.server.answers { _, _ in throw TransportFailure.lost }
    var outcome = await phone.authority.restore(nil)
    precondition(outcome == .offline && phone.server.requests.count == 3 && phone.store.held == [primary: "cred-2"])
    phone.server.answers { _, _ in throw TransportFailure.unsent }
    outcome = await phone.authority.restore(nil)
    precondition(outcome == .offline && phone.server.requests.count == 1 && phone.store.held == [primary: "cred-2"])
  }

  static func checkUnstoredRotation() async throws {
    let phone = try await signedIn()
    phone.store.refusesWrites = true
    phone.server.answers { _, count in
      try reply(200, session("bearer-\(count + 1)"), cookies: ["nessie_refresh=cred-\(count + 1)"])
    }
    let withheld = await phone.authority.renew("bearer-1")
    precondition(withheld == nil, "A bearer is withheld while its credential is not stored")
    let blocked = await phone.authority.restore(nil)
    precondition(blocked == .offline && phone.server.requests.count == 1)
    phone.store.refusesWrites = false
    let renewed = await phone.authority.renew("bearer-1")
    precondition(renewed == "bearer-3" && phone.server.requests[1].header("Cookie") == "nessie_refresh=cred-2")
  }

  static func checkAccounts() async throws {
    let phone = try await signedIn()
    let exchange = CodeExchange(providerId: "uoa", code: "code", codeVerifier: "verifier",
                                redirectUri: "https://app.test/back", locale: "cs", theme: "midnight",
                                organizationId: "org-red", expectedTeam: nil)
    phone.server.answers { request, _ in
      let name = request.header("x-nessie-account-slot")
      return try reply(200, session("bearer-b", user: "ben"), cookies: ["nessie_refresh_\(name)=cred-b"])
    }
    let added = await phone.authority.exchange(exchange, addAccount: true)
    guard let ben = added.session?.slot, let name = ben.name else { preconditionFailure("A new account needs a slot") }
    precondition(phone.store.held == [primary: "cred-1", ben: "cred-b"])
    let sent = phone.server.requests[0]
    precondition(sent.header("Cookie").isEmpty && sent.header("Authorization").isEmpty)
    precondition(sent.fields["locale"] as? String == "cs" && sent.fields["code"] as? String == "code")
    precondition(sent.fields["theme"] as? String == "midnight")
    precondition(sent.fields["organizationId"] as? String == "org-red")

    // The first account's bearer belongs to nobody now in use.
    let foreign = await phone.authority.renew("bearer-1")
    precondition(foreign == nil && phone.server.requests.count == 1)

    phone.server.answers { _, _ in
      try reply(200, ["data": ["accounts": [["slot": NSNull()]]]], cookies: ["nessie_refresh_\(name)=; Max-Age=0"])
    }
    let listed = try await phone.authority.accounts()
    precondition(listed == "[{\"slot\":null}]" && phone.server.requests[0].httpMethod == "GET")
    precondition(phone.server.requests[0].header("Cookie") == "nessie_refresh=cred-1; nessie_refresh_\(name)=cred-b")
    precondition(phone.store.held == [primary: "cred-1"] && phone.events.all == [.signedOut(code: nil)])

    phone.server.answers { _, _ in try refusal(401, "EXTERNAL_AUTH_FAILED") }
    let refused = await phone.authority.exchange(exchange, addAccount: true)
    precondition(refused == .refused(code: "EXTERNAL_AUTH_FAILED") && phone.store.held == [primary: "cred-1"])

    let full = Dictionary(uniqueKeysWithValues: (1...6).map { (slot("000000000000000\($0)"), "cred-\($0)") })
    let crowded = try Phone(full)
    let seventh = await crowded.authority.exchange(exchange, addAccount: false)
    precondition(seventh == .refused(code: "ACCOUNT_LIMIT_REACHED") && crowded.server.requests.isEmpty)

    let fresh = try Phone()
    fresh.server.answers { _, _ in try refusal(401, "TOKEN_INVALID") }
    let input = BootstrapInput(bootstrapToken: "token", displayName: "Ada", email: "a@b.test", password: "password")
    let bootstrap = await fresh.authority.bootstrap(input)
    precondition(bootstrap == .signedOut(code: "TOKEN_INVALID"))
    fresh.server.answers { _, _ in try reply(201, session("bearer-1"), cookies: ["nessie_refresh=cred-1"]) }
    let started = await fresh.authority.bootstrap(input)
    precondition(started.session?.slot == primary && fresh.store.held == [primary: "cred-1"])

    let returning = try Phone()
    let typed = PasswordInput(email: "a@b.test", password: "password")
    returning.server.answers { _, _ in try refusal(401, "INVALID_CREDENTIALS") }
    let wrong = await returning.authority.signInWithPassword(typed, addAccount: false)
    precondition(wrong == .signedOut(code: "INVALID_CREDENTIALS") && returning.store.held.isEmpty)
    returning.server.answers { _, _ in try reply(200, session("bearer-1"), cookies: ["nessie_refresh=cred-1"]) }
    let back = await returning.authority.signInWithPassword(typed, addAccount: false)
    precondition(back.session?.slot == primary && returning.store.held == [primary: "cred-1"])
    precondition(returning.server.requests.last?.url?.path == "/api/auth/session")
    precondition(returning.server.requests.last?.fields as? [String: String]
      == ["email": "a@b.test", "password": "password"])

    let borrowed = try Phone()
    borrowed.server.answers { _, _ in try refusal(401, "LOGIN_CODE_INVALID") }
    let spent = await borrowed.authority.redeemCode("spent")
    precondition(spent == .signedOut(code: "LOGIN_CODE_INVALID") && borrowed.store.held.isEmpty)
    borrowed.server.answers { _, _ in try reply(200, session("bearer-1"), cookies: ["nessie_refresh=cred-1"]) }
    let entered = await borrowed.authority.redeemCode("code")
    precondition(entered.session?.slot == primary && borrowed.store.held == [primary: "cred-1"])
    precondition(borrowed.server.requests.last?.url?.path == "/api/auth/debug-login/redeem")
    precondition(borrowed.server.requests.last?.fields["token"] as? String == "code")
  }

  static func checkLanguage() async throws {
    let phone = try await signedIn()
    let before = await phone.authority.current?.generation
    phone.server.answers { _, _ in try reply(200, session("bearer-2"), cookies: ["nessie_refresh=cred-2"]) }
    let saved = await phone.authority.saveLocale("cs")
    precondition(saved.session?.token == "bearer-2" && saved.session?.generation == before)
    precondition(phone.server.requests.count == 1 && phone.server.requests[0].fields["locale"] as? String == "cs")
    precondition(phone.store.held == [primary: "cred-2"])
    // Only the request of the choice names a language.
    _ = await phone.authority.restore(nil)
    precondition(phone.server.requests.last?.fields.isEmpty == true)

    phone.server.answers { _, _ in throw TransportFailure.unsent }
    let offline = await phone.authority.saveLocale("de")
    let kept = await phone.authority.current?.token
    precondition(offline == .unavailable(status: nil, retryAfter: nil) && kept == "bearer-2")

    let nobody = try Phone()
    let refused = await nobody.authority.saveLocale("cs")
    precondition(refused == .signedOut(code: nil) && nobody.server.requests.isEmpty)
  }

  static func checkSignOut() async throws {
    let phone = try await signedIn()
    phone.server.answers { _, _ in throw TransportFailure.unsent }
    try await phone.authority.signOut(primary)
    precondition(phone.store.held.isEmpty && phone.journal.all.first == "remove original",
                 "The credential is gone before the server is asked, reachable or not")
    let request = phone.server.requests[0]
    precondition(request.httpMethod == "DELETE" && request.header("Cookie") == "nessie_refresh=cred-1"
      && request.header("Authorization") == "Bearer bearer-1")
    let renewed = await phone.authority.renew("bearer-1")
    precondition(renewed == nil && phone.authority.issued("bearer-1"))

    // Signing out does not open another account that is still on the phone.
    let pair = try Phone([primary: "cred-0", slot(second): "cred-b"], last: slot(second))
    pair.server.answers { _, _ in try reply(204) }
    try await pair.authority.signOut(slot(second))
    let next = await pair.authority.restore(nil)
    precondition(next == .signedOut(code: nil) && pair.store.held == [primary: "cred-0"])
  }

  static func checkProofForOneTeam() async throws {
    let phone = try await signedIn()
    let exchange = CodeExchange(providerId: "uoa", code: "code", codeVerifier: "verifier",
                                redirectUri: "https://app.test/back", locale: "cs", theme: "midnight",
                                expectedTeam: blue)
    phone.server.answers { request, _ in
      switch (request.httpMethod, request.url?.path) {
      case (_, "/api/auth/refresh"):
        return try reply(200, session("bearer-2"), cookies: ["nessie_refresh=cred-2"])
      case ("DELETE", _): return try reply(204, cookies: ["nessie_refresh=; Max-Age=0"])
      default: return try reply(200, session("bearer-x", team: "green"), cookies: ["nessie_refresh=cred-x"])
      }
    }
    let wrong = await phone.authority.exchange(exchange, addAccount: false)
    precondition(wrong == .refused(code: "TEAM_TARGET_MISMATCH") && phone.store.held == [primary: "cred-2"],
                 "A session on another team leaves the current one as it was")
    let requests = phone.server.requests
    precondition(requests.count == 3 && requests[1].header("Authorization") == "Bearer bearer-2"
      && requests[1].fields["locale"] == nil && requests[1].fields["theme"] as? String == "midnight"
      && requests[1].fields["teamSession"] == nil)
    precondition(requests[2].httpMethod == "DELETE" && requests[2].header("Cookie") == "nessie_refresh=cred-x"
      && requests[2].header("Authorization") == "Bearer bearer-x")
    let current = await phone.authority.current
    precondition(current?.token == "bearer-2" && current?.team == red)

    phone.server.answers { request, _ in
      if request.url?.path == "/api/auth/refresh" {
        return try reply(200, session("bearer-3"), cookies: ["nessie_refresh=cred-3"])
      }
      return try reply(200, session("bearer-4", team: "blue"), cookies: ["nessie_refresh=cred-4"])
    }
    let right = await phone.authority.exchange(exchange, addAccount: false)
    precondition(right.session?.team == blue && right.session?.generation != current?.generation)
    precondition(phone.store.held == [primary: "cred-4"])
  }

  static func checkProviderSwitch() async throws {
    var phone = try await signedIn()
    phone.server.answers { _, _ in
      try reply(200, session("bearer-2", team: "blue"), cookies: ["nessie_refresh=cred-2"])
    }
    var outcome = await phone.authority.switchTeam(.uoa(blue))
    precondition(outcome.session?.team == blue && phone.store.held == [primary: "cred-2"])
    let request = phone.server.requests[0]
    precondition(request.url?.path == "/api/auth/session" && request.fields["teamSession"] as? Bool == true)

    phone = try await signedIn()
    phone.server.answers { _, _ in try refusal(403, "INTERACTION_REQUIRED") }
    outcome = await phone.authority.switchTeam(.uoa(blue))
    precondition(outcome == .reauthorise(code: "INTERACTION_REQUIRED", target: blue))
    precondition(phone.store.held == [primary: "cred-1"])

    phone.server.answers { request, _ in
      if request.url?.path == "/api/auth/session" { return try refusal(409, "TEAM_SESSION_OWN_TEAM") }
      return try reply(200, session("bearer-3", team: "blue"), cookies: ["nessie_refresh=cred-3"])
    }
    outcome = await phone.authority.switchTeam(.uoa(blue))
    precondition(outcome.session?.token == "bearer-3" && phone.server.requests.last?.url?.path == "/api/auth/uoa/team")

    // The provider's switch can find the whole sign-in ended.
    phone = try await signedIn()
    phone.server.answers { request, _ in
      if request.url?.path == "/api/auth/session" { return try refusal(409, "TEAM_SESSION_OWN_TEAM") }
      return try refusal(401, "TEAM_SWITCH_REAUTH_REQUIRED", cookies: ["nessie_refresh=; Max-Age=0"])
    }
    outcome = await phone.authority.switchTeam(.uoa(blue))
    precondition(outcome == .signedOut(code: "TEAM_SWITCH_REAUTH_REQUIRED") && phone.store.held.isEmpty)
  }

  static func checkLocalSwitch() async throws {
    let phone = try await signedIn()
    phone.server.answers { request, count in
      if request.url?.path == "/api/auth/refresh" {
        return try reply(200, session("bearer-2"), cookies: ["nessie_refresh=cred-2"])
      }
      if count == 1 { return try refusal(401, "TOKEN_EXPIRED") }
      return try reply(200, session("bearer-3", team: "blue"))
    }
    let choice = TeamChoice.local(organizationId: "org-blue", projectId: "project", teamId: "blue")
    let outcome = await phone.authority.switchTeam(choice)
    precondition(outcome.session?.scope.team == "blue" && phone.store.held == [primary: "cred-2"])
    precondition(phone.server.requests.map { $0.header("Authorization") } == ["Bearer bearer-1", "", "Bearer bearer-2"])
    phone.server.answers { _, _ in try refusal(403, "NOT_A_MEMBER") }
    let refused = await phone.authority.switchTeam(choice)
    precondition(refused == .refused(code: "NOT_A_MEMBER"))
  }

  /// The real transport against a loopback server.
  static func checkTransport(_ origin: String) async throws {
    let origins = try SessionOrigins(api: origin, admin: origin)
    let transport = URLSessionTransport()
    func send(_ path: String) async throws -> TransportReply {
      let call = try SessionCall(path: path, fields: [:])
      return try await transport.send(call.request(to: origins, slot: slot(second), cookies: [slot(second): "sent"]))
    }
    let cookies = try await send("/cookies")
    precondition(cookies.status == 200)
    precondition(SetCookie.change(of: slot(second), in: cookies.setCookie) == .replaced("next"))
    precondition(SetCookie.change(of: primary, in: cookies.setCookie) == .replaced("other"))
    let echoed = try JSONSerialization.jsonObject(with: try await send("/cookies").body) as? [String: String]
    precondition(echoed?["cookie"] == "nessie_refresh_\(second)=sent" && echoed?["slot"] == second,
                 "The transport keeps no cookie of its own")
    let redirected = try await send("/redirect")
    precondition(redirected.status == 302)
    do {
      _ = try await send("/hang-up")
      preconditionFailure("A dropped connection has no answer")
    } catch let failure as TransportFailure { precondition(failure == .lost) }
    do {
      let nowhere = try SessionOrigins(api: "http://127.0.0.1:1", admin: origin)
      _ = try await transport.send(
        SessionCall(path: "/", fields: [:]).request(to: nowhere, slot: nil, cookies: [:]))
      preconditionFailure("Nothing listens there")
    } catch let failure as TransportFailure { precondition(failure == .unsent) }
  }
}
