package works.nessie.chat

private val sixDigits = Regex("[0-9]{6}")

/**
 * What the review of a prepared Computers change may offer, worked out from plain values so it can be checked
 * without a screen. The server decides what is allowed; this only decides when the button may be pressed.
 * Deliberately not a data class, so nothing prints the password.
 */
internal class ExecutorConfirmRules(
    promotion: Boolean,
    /** The prepared record's status; empty while nothing is loaded. */
    status: String,
    requiresVerification: Boolean,
    method: String,
    /**
     * Whether this app can describe the change, found the permissions it names, and may hand them over.
     * A workspace promotion has none of the three to answer for.
     */
    reviewable: Boolean,
    policyFound: Boolean,
    grantReady: Boolean,
    busy: Boolean,
    password: String,
    /** The emailed code's challenge; empty until a code has been sent. */
    challenge: String,
    code: String,
    needsAuthenticator: Boolean,
    authenticator: String,
) {
    val usesCode = requiresVerification && method == "sso_code"
    val usesPassword = requiresVerification && method == "password"

    /** The change needs proof this app cannot ask for, so only cancelling is left. */
    val unsupported = requiresVerification && !usesPassword && !usesCode

    /** The next press asks for a code instead of confirming. */
    val sendsCode = usesCode && challenge.isEmpty()

    private val codesReady = !usesCode || challenge.isEmpty() ||
        (sixDigits.matches(code) && (!needsAuthenticator || sixDigits.matches(authenticator)))

    val canConfirm = !busy && status == "pending" && !unsupported &&
        (!usesPassword || password.isNotEmpty()) && codesReady &&
        (promotion || (reviewable && policyFound && grantReady))
}
