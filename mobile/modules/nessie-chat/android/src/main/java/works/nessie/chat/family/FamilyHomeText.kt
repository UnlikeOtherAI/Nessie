package works.nessie.chat

/** Text from `FamilyHome.xcstrings`, built by `interface/family-home-strings.mjs`. */
internal fun PageSession.famHome(key: String, vararg values: Pair<String, Any?>): String =
    copy.text("FamilyHome", key, *values)

/** A counted line (`key_one`, `key_few`, `key_other`), in the reader's language. */
internal fun PageSession.famHomeCount(key: String, count: Int, vararg values: Pair<String, Any?>): String {
    val form = when {
        count == 1 -> "one"
        copy.locale.language == "cs" && count in 2..4 -> "few"
        else -> "other"
    }
    val filled = arrayOf(*values, "count" to count)
    val specific = famHome("${key}_$form", *filled)
    return if (specific != "${key}_$form") specific else famHome("${key}_other", *filled)
}
