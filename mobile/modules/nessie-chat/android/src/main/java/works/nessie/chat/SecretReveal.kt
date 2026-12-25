package works.nessie.chat

import org.json.JSONObject

/*
 * The exchange behind every Show and Copy (docs/secret-management-spec.md → "Showing a secret").
 * The admin key field and the family Safe draw their own controls over it. It keeps no value.
 */

private const val SECRET_ROOT = "/api/v1/workflows/secrets/"

/** Not a data class: a generated `toString` would print the value. */
internal class RevealedSecret(val value: String, val hideAfterSeconds: Int)

/** An empty `id` means no code was sent. */
internal class SecretChallenge(val id: String, val secondFactor: Boolean)

/** What a refused or failed call means to the person asking. */
internal enum class SecretRefusal {
    VerificationRequired, WrongProof, VerificationUnavailable, RateLimited, Denied, Failed,
}

/** The value and how long it may be shown; null when the answer carries no usable one. */
internal suspend fun PageSession.readSecret(reference: String): RevealedSecret? {
    val data = post(SECRET_ROOT + segment(reference) + "/reveal", JSONObject())
    val value = data.opt("value") as? String ?: return null
    val seconds = data.optInt("hideAfterSeconds")
    return if (seconds > 0) RevealedSecret(value, seconds) else null
}

/** Sends a code to the person's email. */
internal suspend fun PageSession.sendSecretCode(): SecretChallenge {
    val data = post(SECRET_ROOT + "reveal-verification/challenge", JSONObject())
    return SecretChallenge(data.text("challengeId"), data.optBoolean("twoFactorRequired"))
}

/** The body is built before the call suspends, so the caller may clear its fields at once. */
internal fun secretProof(method: String, proof: String, challenge: String, factor: String?): JSONObject =
    if (method == "password") JSONObject().put("currentPassword", proof)
    else JSONObject().put(
        "verification",
        JSONObject().put("challengeId", challenge).put("code", proof)
            .apply { if (factor != null) put("twoFactorCode", factor) },
    )

internal suspend fun PageSession.verifySecretReveal(body: JSONObject) {
    post(SECRET_ROOT + "reveal-verification", body)
}

internal fun secretRefusal(error: Exception): SecretRefusal =
    when ((error as? PageFailure)?.detail?.text("code")) {
        "SECRET_REVEAL_VERIFICATION_REQUIRED" -> SecretRefusal.VerificationRequired
        "SECRET_REVEAL_VERIFICATION_FAILED" -> SecretRefusal.WrongProof
        "SECRET_REVEAL_VERIFICATION_UNAVAILABLE" -> SecretRefusal.VerificationUnavailable
        "SECRET_REVEAL_RATE_LIMITED" -> SecretRefusal.RateLimited
        "SECRET_REVEAL_DENIED", "SECRET_REVEAL_PERSON_ONLY", "SUPERVISED_MEMBER",
        "SECRET_NOT_FOUND", "SECRET_NOT_ACTIVE" -> SecretRefusal.Denied
        else -> SecretRefusal.Failed
    }

/** How the person proves who they are: `password`, `sso_code` or `unavailable`. */
internal fun secretMethod(error: Exception): String =
    (error as? PageFailure)?.details?.text("method")?.takeIf { it == "password" || it == "sso_code" }
        ?: "unavailable"

internal fun isSecretCode(text: String): Boolean = text.length == 6 && text.all { it in '0'..'9' }
