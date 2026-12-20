package works.nessie.chat

import kotlin.math.log2

// Deliberately not a data class. The held value must never appear in generated diagnostics or saved state.
internal class HeldCredential(val value: String, val name: String, val mask: String, val replacement: String)

/** Keep the structural checks in sync with ChatSecretScan.swift and packages/schemas/src/secret-scan.ts. */
internal object ChatSecretScan {
    private const val generic = "SERVICE_SECRET"
    private const val mask = "••••••••••••"
    private val ignoreCase = RegexOption.IGNORE_CASE
    private val assignment = """(?:[A-Za-z0-9]{1,30}[_-])?(?:api[_-]?key|token|password|passwd|pwd|secret|authorization|credential)""" +
        """(?:[_-][A-Za-z0-9]{1,30}){0,3}["']?(?:(?:\s*[=:])?\s+bearer\s+|\s*[=:]\s*["']?)"""
    private val assignments = Regex("""(?<![A-Za-z0-9])($assignment)([^\s"'\x60]{12,})""", ignoreCase)
    private val protocols = Regex(
        """\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqps?|https?)://)[^\s/:]+:[^\s@/]+@[^\s/]+""",
        ignoreCase,
    )
    private val patterns = listOf(
        "STRIPE_API_KEY" to Regex("""\b((?:sk|rk)_(?:live|test)_)[A-Za-z0-9]{16,}\b"""),
        "GITHUB_TOKEN" to Regex("""\b(gh[pousr]_)[A-Za-z0-9]{30,}\b"""),
        "GITHUB_TOKEN" to Regex("""\b(github_pat_)[A-Za-z0-9_]{40,}\b"""),
        "GITHUB_TOKEN" to Regex("""\b(glpat-)[A-Za-z0-9_-]{20,}\b"""),
        "ANTHROPIC_API_KEY" to Regex("""\b(sk-ant-)[A-Za-z0-9_-]{20,}\b"""),
        "OPENAI_API_KEY" to Regex("""\b(sk-(?:proj-)?)[A-Za-z0-9_-]{20,}\b"""),
        "AWS_ACCESS_KEY_ID" to Regex("""\b(AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}\b"""),
        "DATABASE_URL" to protocols,
        generic to Regex("""(-----BEGIN(?: [A-Z0-9]+)? PRIVATE KEY-----)[\s\S]*?-----END(?: [A-Z0-9]+)? PRIVATE KEY-----"""),
        generic to Regex("""\b(xox[abprs]-)[A-Za-z0-9-]{20,}\b"""),
        generic to Regex("""\b((?:hf|npm)_)[A-Za-z0-9_-]{20,}\b"""),
        generic to Regex("""\b(AIza)[A-Za-z0-9_-]{30,}\b"""),
        generic to Regex("""\b(eyJ)[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b"""),
        generic to Regex("""\bhttps?://hooks\.slack\.com/services/[A-Za-z0-9]+/[A-Za-z0-9]+/[A-Za-z0-9]{16,}""", ignoreCase),
        generic to Regex("""\bhttps?://(?:ptb\.|canary\.)?discord(?:app)?\.com/api/webhooks/\d+/[A-Za-z0-9_-]{20,}""", ignoreCase),
        generic to Regex("""(?<![A-Za-z0-9_-])(?:bot)?\d{6,}:AA[A-Za-z0-9_-]{30,}""", ignoreCase),
    )
    private val label = Regex(
        """(?:sha(?:1|256|384|512)(?:sum)?|md5(?:sum)?|blake3|etag|checksum|digest|integrity|""" +
            """(?:request|trace|span|session|correlation|commit|revision|build|run)[-_ ]?id)["'\s:=_-]{0,4}$""", ignoreCase,
    )
    private val reference = Regex("^(?:sec|ref|run|req|job|evt|msg|css|obj|txn|nessie)[_-]", ignoreCase)
    private val uuid = Regex("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", ignoreCase)
    private val url = Regex("""\bhttps?://[^\s<>"'\x60]+""", ignoreCase)
    private val runs = Regex("""(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])""")
    private val base64 = Regex("""(?<![A-Za-z0-9+/=])[A-Za-z0-9+/]{32,}={0,2}(?![A-Za-z0-9+/])""")
    private val hex = Regex("(?:[0-9a-f]+|[0-9A-F]+)")

    private fun randomRun(value: String, encoded: Boolean): Boolean {
        val hexadecimal = !encoded && hex.matches(value)
        if (hexadecimal && value.length == 40) return false
        if (encoded && '+' !in value && '=' !in value) return false
        if (!hexadecimal) {
            if (uuid.matches(value) || reference.containsMatchIn(value)) return false
            val groups = listOf(value.any(Char::isLowerCase), value.any(Char::isUpperCase), value.any(Char::isDigit),
                value.any { it == '_' || it == '-' })
            if (groups.count { it } < 3) return false
        }
        val entropy = value.groupingBy { it }.eachCount().values.sumOf {
            val probability = it.toDouble() / value.length
            -probability * log2(probability)
        }
        return entropy >= if (hexadecimal) 3.5 else 4.0
    }

    private class Match(val range: IntRange, val name: String, val prefix: String, val value: String)

    fun capture(text: String): HeldCredential? {
        if (text.length < 16) return null
        val found = mutableListOf<Match>()
        for ((key, regex) in patterns) for (result in regex.findAll(text)) {
            found += Match(result.range, key, result.groupValues.getOrNull(1).orEmpty(), result.value)
        }
        for (result in assignments.findAll(text)) {
            // A redacted assignment goes through the same checks as any message before delivery.
            if (result.groupValues[2] != mask) found += Match(result.range, generic, result.groupValues[1], result.groupValues[2])
        }
        if (text.length >= 32) {
            val paths = url.findAll(text).map { match ->
                val start = match.range.first
                val path = match.value.substringBefore('?').substringBefore('#')
                val host = path.indexOf("://") + 3
                val authority = path.indexOf('/', host).takeIf { it >= 0 } ?: path.length
                val afterUser = path.lastIndexOf('@', authority) + 1
                start + maxOf(afterUser, host) until start + path.length
            }.toList()
            for (regex in listOf(runs, base64)) for (result in regex.findAll(text)) {
                val index = result.range.first
                if (paths.any { index in it } || label.containsMatchIn(text.substring(maxOf(0, index - 64), index))) continue
                if (randomRun(result.value, regex == base64)) found += Match(result.range, generic, "", result.value)
            }
        }
        if (found.isEmpty()) return null
        found.sortWith(compareBy<Match> { it.range.first }.thenByDescending { it.range.last })
        val first = found.first()
        val safe = buildString {
            var end = 0
            for (part in found) {
                if (part.range.first >= end) {
                    append(text, end, part.range.first)
                    append(part.prefix).append(mask)
                }
                // Overlapping token shapes must not expose a suffix of either value.
                end = maxOf(end, part.range.last + 1)
            }
            append(text, end, text.length)
        }
        return HeldCredential(first.value, first.name, first.prefix + mask, safe)
    }
}

internal fun safeChatDraft(text: String) = ChatSecretScan.capture(text)?.replacement ?: text
