package works.nessie.chat

/**
 * Localized text from `FamilyHousehold.xcstrings`, the wording of the Notes, Safe, Parents, Plan
 * and Setup screens (`node mobile/test/family-native/household-strings.mjs`).
 */
internal fun PageSession.famHouse(key: String, vararg values: Pair<String, Any?>): String =
    copy.text("FamilyHousehold", key, *values)

/** A counted line (`key_one`, `key_few`, `key_other`), in the reader's language. */
internal fun PageSession.famHouseCount(key: String, count: Int, vararg values: Pair<String, Any?>): String {
    val form = when {
        count == 1 -> "one"
        copy.locale.language == "cs" && count in 2..4 -> "few"
        else -> "other"
    }
    val filled = arrayOf(*values, "count" to count)
    val specific = famHouse("${key}_$form", *filled)
    return if (specific != "${key}_$form") specific else famHouse("${key}_other", *filled)
}

/** A person's name as the family screens draw it (`userDisplayLabel` on the web). */
internal fun PageSession.famHouseName(name: String): String = name.ifEmpty { famHouse("common.unknownUser") }
