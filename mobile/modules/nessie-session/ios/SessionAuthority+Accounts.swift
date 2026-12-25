import Foundation

/// Signing in, listing accounts and signing out.
extension SessionAuthority {
  private struct Parting: Sendable {
    let place: Place
    let credential: String?
    let bearer: String?
    let forgotten: Bool
  }

  func exchange(_ exchange: CodeExchange, addAccount: Bool) async -> SessionOutcome {
    await enqueue { await self.runExchange(exchange, addAccount: addAccount) }.value
  }

  func bootstrap(_ input: BootstrapInput) async -> SessionOutcome {
    await enqueue {
      await self.signIn(path: "/api/auth/bootstrap", fields: [
        "bootstrapToken": input.bootstrapToken, "displayName": input.displayName,
        "email": input.email, "password": input.password
      ], addAccount: false)
    }.value
  }

  /// The password of an installation that keeps its own accounts. No other server accepts one.
  func signInWithPassword(_ input: PasswordInput, addAccount: Bool) async -> SessionOutcome {
    await enqueue {
      await self.signIn(
        path: "/api/auth/session", fields: ["email": input.email, "password": input.password],
        addAccount: addAccount)
    }.value
  }

  /// Signs in with a one-off code made on another device.
  func redeemCode(_ code: String) async -> SessionOutcome {
    await enqueue {
      await self.signIn(path: "/api/auth/debug-login/redeem", fields: ["token": code], addAccount: false)
    }.value
  }

  /// Saves the language of the open account where its identity lives. The server does that with a renewal.
  func saveLocale(_ locale: String) async -> SessionOutcome {
    guard let slot = current?.slot else { return .signedOut(code: nil) }
    return await enqueue { await self.runSaveLocale(locale, slot: slot) }.value
  }

  private func runSaveLocale(_ locale: String, slot: AccountSlot) async -> SessionOutcome {
    // Another account was opened meanwhile. This one must not come back in its place.
    guard let session = current else { return .signedOut(code: nil) }
    guard session.slot == slot else { return .signedIn(session) }
    return await refresh(slot, locale: locale)
  }

  private func runExchange(_ exchange: CodeExchange, addAccount: Bool) async -> SessionOutcome {
    var fields = [
      "providerId": exchange.providerId, "code": exchange.code,
      "codeVerifier": exchange.codeVerifier, "redirectUri": exchange.redirectUri
    ]
    if let theme = exchange.theme { fields["theme"] = theme }
    if let target = exchange.expectedTeam { return await prove(target, with: fields) }
    if let locale = exchange.locale { fields["locale"] = locale }
    if let organization = exchange.organizationId { fields["organizationId"] = organization }
    return await signIn(path: "/api/auth/session", fields: fields, addAccount: addAccount)
  }

  /// A new sign-in never takes the place of another one: it gets a slot nobody uses.
  private func signIn(path: String, fields: [String: String], addAccount: Bool) async -> SessionOutcome {
    guard let place = place() else { return .offline }
    let slot: AccountSlot
    let answer: SessionAnswer
    do {
      let taken = Set(try place.store.slots()).union(unsaved.keys)
      // Checked first, because the server accepts a provider code only once.
      guard taken.count < Self.accountLimit else { return .refused(code: "ACCOUNT_LIMIT_REACHED") }
      slot = addAccount || taken.contains(.original) ? .minted() : .original
      let call = try SessionCall(path: path, fields: fields)
      answer = await deliver(call, as: slot, cookies: [:], in: place, replays: 0)
    } catch {
      host.note("The signed-in accounts could not be read.")
      return .offline
    }
    guard let payload = answer.payload else {
      let refusal = outcome(of: answer)
      guard case .refused(let code) = refusal, current == nil, !addAccount else { return refusal }
      return .signedOut(code: code)
    }
    guard case .replaced(let credential) = answer.change else {
      return .unavailable(status: answer.status, retryAfter: nil)
    }
    guard keep(answer.change, for: slot, in: place) else {
      // A sign-in this device cannot store would be gone at the next launch.
      unsaved[slot] = nil
      await revoke(credential, bearer: payload.token, slot: slot, in: place)
      return .unavailable(status: answer.status, retryAfter: nil)
    }
    return .signedIn(admit(payload, in: slot, at: place))
  }

  /// JSON `SignedInAccount[]`. The server answers for every credential it is shown and rotates none.
  func accounts() async throws -> String {
    try await enqueue { await self.readAccounts() }.value.get()
  }

  private func readAccounts() async -> Result<String, SessionFailure> {
    let failure = Result<String, SessionFailure>.failure(SessionFailure(code: "ACCOUNTS_UNAVAILABLE"))
    guard let place = place() else { return failure }
    do {
      var cookies: [AccountSlot: String] = [:]
      for slot in Set(try place.store.slots()).union(unsaved.keys) {
        cookies[slot] = try credential(of: slot, in: place)
      }
      guard !cookies.isEmpty else { return .success("[]") }
      let request = try SessionCall(method: "GET", path: "/api/auth/accounts")
        .request(to: place.origins, slot: nil, cookies: cookies)
      let reply = try await transport.send(request)
      guard (200..<300).contains(reply.status),
        let root = try JSONSerialization.jsonObject(with: reply.body) as? [String: Any],
        let accounts = (root["data"] as? [String: Any])?["accounts"] as? [Any],
        let text = String(bytes: try JSONSerialization.data(withJSONObject: accounts), encoding: .utf8)
      else { return failure }
      for slot in cookies.keys where SetCookie.change(of: slot, in: reply.setCookie) == .cleared {
        let open = current?.slot == slot
        let ended = end(slot, code: nil, in: place)
        // The caller asked for a list and cannot tell from it that its own session is over.
        if open { bearers.announce(ended) }
      }
      return .success(text)
    } catch {
      host.note("The signed-in accounts could not be read.")
      return failure
    }
  }

  /// The credential is gone from this device before the server is asked, so neither a dead network nor
  /// a closed app can leave the person signed in.
  func signOut(_ slot: AccountSlot) async throws {
    guard let parting = await enqueue({ await self.part(with: slot) }).value else {
      throw SessionFailure(code: "NOT_CONFIGURED")
    }
    if let credential = parting.credential {
      let release = await host.keepAwake()
      await revoke(credential, bearer: parting.bearer, slot: slot, in: parting.place)
      release()
    }
    if !parting.forgotten { throw SessionFailure(code: "CREDENTIAL_NOT_REMOVED") }
  }

  private func part(with slot: AccountSlot) -> Parting? {
    guard let place = place() else { return nil }
    let bearer = current?.slot == slot ? current?.token : nil
    var credential = unsaved[slot]
    if credential == nil {
      do {
        credential = try place.store.read(slot)
      } catch {
        host.note("A credential could not be read at sign-out.")
      }
    }
    unsaved[slot] = nil
    if current?.slot == slot { current = nil }
    do {
      try place.store.remove(slot)
      return Parting(place: place, credential: credential, bearer: bearer, forgotten: true)
    } catch {
      host.note("A credential could not be removed at sign-out.")
      return Parting(place: place, credential: credential, bearer: bearer, forgotten: false)
    }
  }

  /// Ends one sign-in on the server. Nothing on this device depends on the answer.
  func revoke(_ credential: String, bearer: String?, slot: AccountSlot, in place: Place) async {
    do {
      let call = try SessionCall(method: "DELETE", path: "/api/auth/session", bearer: bearer)
      let answer = await deliver(call, as: slot, cookies: [slot: credential], in: place, replays: 1)
      if answer.status != 204 { host.note("The server did not confirm a sign-out.") }
    } catch {
      host.note("A sign-out could not be sent.")
    }
  }
}
