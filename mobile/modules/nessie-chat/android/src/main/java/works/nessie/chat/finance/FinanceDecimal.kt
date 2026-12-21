package works.nessie.chat

private val decimal = Regex("""-?(0|[1-9][0-9]{0,17})(\.[0-9]{1,12})?""")

internal fun financeDecimal(value: String, scale: Int, signed: Boolean = false): String? {
    val raw = value.replace(',', '.')
    if (!decimal.matches(raw) || raw.substringAfter('.', "").length > scale ||
        (raw.startsWith('-') && (!signed || raw.none { it in '1'..'9' }))) return null
    return raw
}
