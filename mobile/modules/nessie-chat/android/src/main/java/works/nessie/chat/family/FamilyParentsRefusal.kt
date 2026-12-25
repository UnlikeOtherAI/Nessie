package works.nessie.chat

/**
 * The web's sentence for a refused action (`refusalCopy` in `admin/src/facades/forms/form-errors.ts`):
 * chosen by status, never the server's own English. Anything else says [fallback].
 */
internal fun PageSession.familyRefusalText(failure: Exception, fallback: String): String {
    val refused = failure as? PageFailure ?: return fallback
    val key = when (refused.code) {
        "HTTP_401" -> "signInAgain"
        "HTTP_403" -> "forbidden"
        "HTTP_503" ->
            if (refused.detail?.optString("code") == "UOA_AUTHORIZATION_UNAVAILABLE") "accessUnavailable"
            else "serviceUnavailable"
        "HTTP_502", "HTTP_504" -> "serviceUnavailable"
        else -> return fallback
    }
    return famHouse("forms.$key")
}
