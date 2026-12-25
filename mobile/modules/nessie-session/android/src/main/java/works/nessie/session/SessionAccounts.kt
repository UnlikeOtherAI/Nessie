package works.nessie.session

import org.json.JSONObject

// Signing in, listing accounts and signing out.

internal suspend fun SessionCore.exchange(exchange: CodeExchange, addAccount: Boolean): SessionOutcome = enqueue {
    val fields = JSONObject().put("providerId", exchange.providerId).put("code", exchange.code)
        .put("codeVerifier", exchange.codeVerifier).put("redirectUri", exchange.redirectUri)
    if (exchange.theme != null) fields.put("theme", exchange.theme)
    if (exchange.expectedTeam != null) prove(exchange.expectedTeam, fields)
    else {
        if (exchange.locale != null) fields.put("locale", exchange.locale)
        if (exchange.organizationId != null) fields.put("organizationId", exchange.organizationId)
        signIn("/api/auth/session", fields, addAccount)
    }
}.await()

internal suspend fun SessionCore.bootstrap(input: BootstrapInput): SessionOutcome = enqueue {
    signIn("/api/auth/bootstrap", JSONObject().put("bootstrapToken", input.bootstrapToken)
        .put("displayName", input.displayName).put("email", input.email).put("password", input.password), false)
}.await()

/** The password of an installation that keeps its own accounts. No other server accepts one. */
internal suspend fun SessionCore.signInWithPassword(input: PasswordInput, addAccount: Boolean): SessionOutcome =
    enqueue {
        signIn("/api/auth/session", JSONObject().put("email", input.email).put("password", input.password), addAccount)
    }.await()

/** Signs in with a one-off code made on another device. */
internal suspend fun SessionCore.redeemCode(code: String): SessionOutcome = enqueue {
    signIn("/api/auth/debug-login/redeem", JSONObject().put("token", code), false)
}.await()

/** Saves the language of the open account where its identity lives. The server does that with a renewal. */
internal suspend fun SessionCore.saveLocale(locale: String): SessionOutcome {
    val slot = current?.slot ?: return SessionOutcome.SignedOut(null)
    return enqueue {
        // Another account was opened meanwhile. This one must not come back in its place.
        val session = current
        when {
            session == null -> SessionOutcome.SignedOut(null)
            session.slot != slot -> SessionOutcome.SignedIn(session)
            else -> refresh(slot, locale)
        }
    }.await()
}

/** A new sign-in never takes the place of another one: it gets a slot nobody uses. */
private suspend fun SessionCore.signIn(path: String, fields: JSONObject, addAccount: Boolean): SessionOutcome {
    val place = place() ?: return SessionOutcome.offline
    val taken = try {
        place.store.slots() + unsaved.keys
    } catch (_: SessionFailure) {
        host.note("The signed-in accounts could not be read.")
        return SessionOutcome.offline
    }
    // Checked first, because the server accepts a provider code only once.
    if (taken.size >= SessionCore.ACCOUNT_LIMIT) return SessionOutcome.Refused("ACCOUNT_LIMIT_REACHED")
    val slot = if (addAccount || AccountSlot.original in taken) AccountSlot.minted() else AccountSlot.original
    val answer = deliver(SessionCall("POST", path, fields), slot, null, place, 0)
    val payload = answer.payload
    if (payload == null) {
        val refusal = outcome(answer)
        return if (refusal is SessionOutcome.Refused && current == null && !addAccount) {
            SessionOutcome.SignedOut(refusal.code)
        } else refusal
    }
    val change = answer.change as? CredentialChange.Replaced ?: return SessionOutcome.Unavailable(answer.status, null)
    if (!keep(change, slot, place)) {
        // A sign-in this device cannot store would be gone at the next launch.
        unsaved.remove(slot)
        revoke(change.credential, payload.token, slot, place)
        return SessionOutcome.Unavailable(answer.status, null)
    }
    return SessionOutcome.SignedIn(admit(payload, slot, place))
}

/** JSON `SignedInAccount[]`. The server answers for every credential it is shown and rotates none. */
internal suspend fun SessionCore.accounts(): String = enqueue {
    val place = place() ?: throw SessionFailure("ACCOUNTS_UNAVAILABLE")
    val cookies = (place.store.slots() + unsaved.keys)
        .mapNotNull { slot -> credential(slot, place)?.let { slot to it } }.toMap()
    if (cookies.isEmpty()) return@enqueue "[]"
    val reply = try {
        transport.send(SessionCall("GET", "/api/auth/accounts").request(place.origins, null, cookies))
    } catch (failure: TransportFailure) {
        throw SessionFailure("ACCOUNTS_UNAVAILABLE", failure)
    }
    val data = if (reply.status in 200..299) parse(reply.body)?.optJSONObject("data") else null
    val accounts = data?.optJSONArray("accounts") ?: throw SessionFailure("ACCOUNTS_UNAVAILABLE")
    for (slot in cookies.keys.filter { CredentialChange.of(it, reply.setCookie) == CredentialChange.Cleared }) {
        val open = current?.slot == slot
        val ended = end(slot, null, place)
        // The caller asked for a list and cannot tell from it that its own session is over.
        if (open) bearers.announce(ended)
    }
    accounts.toString()
}.await()

/**
 * The credential is gone from this device before the server is asked, so neither a dead network nor a closed
 * app can leave the person signed in.
 */
internal suspend fun SessionCore.signOut(slot: AccountSlot) {
    val parting = enqueue { part(slot) }.await()
    if (parting.credential != null) revoke(parting.credential, parting.bearer, slot, parting.place)
    if (!parting.forgotten) throw SessionFailure("CREDENTIAL_NOT_REMOVED")
}

private class Parting(
    val place: SessionCore.Place, val credential: String?, val bearer: String?, val forgotten: Boolean,
)

private fun SessionCore.part(slot: AccountSlot): Parting {
    val place = place() ?: throw SessionFailure("NOT_CONFIGURED")
    val bearer = current?.takeIf { it.slot == slot }?.token
    val credential = unsaved.remove(slot) ?: try {
        place.store.read(slot)
    } catch (_: SessionFailure) {
        host.note("A credential could not be read at sign-out.")
        null
    }
    if (current?.slot == slot) current = null
    val forgotten = try {
        place.store.remove(slot)
        true
    } catch (_: SessionFailure) {
        host.note("A credential could not be removed at sign-out.")
        false
    }
    return Parting(place, credential, bearer, forgotten)
}

/** Ends one sign-in on the server. Nothing on this device depends on the answer. */
internal suspend fun SessionCore.revoke(
    credential: String, bearer: String?, slot: AccountSlot, place: SessionCore.Place,
) {
    val answer = deliver(SessionCall("DELETE", "/api/auth/session", bearer = bearer), slot, credential, place, 1)
    if (answer.status != 204) host.note("The server did not confirm a sign-out.")
}
