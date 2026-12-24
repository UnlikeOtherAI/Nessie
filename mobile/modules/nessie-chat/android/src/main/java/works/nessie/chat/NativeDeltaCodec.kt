package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.security.MessageDigest
import kotlin.math.abs
import kotlin.math.truncate

/**
 * Cross-platform canonical JSON, SHA-256 hashing, and structural delta (`nd1`) codec.
 * Mirrors `api/src/lib/native-delta/codec.ts` and iOS `NativeDeltaCodec.swift` byte-for-byte.
 */
internal object NativeDeltaCodec {
    private const val DELTA_TAG = "\$d"
    private const val MAX_SAFE_INTEGER = 9_007_199_254_740_991.0
    private val HEX_64 = Regex("^[0-9a-f]{64}$")
    private val PROXY_SUFFIX = Regex("-(?:gzip|br|zstd|deflate)$", RegexOption.IGNORE_CASE)

    fun parseJson(raw: String): Any? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return JSONObject.NULL
        return JSONTokener(trimmed).nextValue()
    }

    fun canonicalJson(value: Any?): String {
        val out = StringBuilder()
        appendCanonical(value, out)
        return out.toString()
    }

    fun sha256Hex(text: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
        val out = StringBuilder(digest.size * 2)
        for (byte in digest) {
            val v = byte.toInt() and 0xFF
            out.append("0123456789abcdef"[v ushr 4])
            out.append("0123456789abcdef"[v and 0x0F])
        }
        return out.toString()
    }

    fun canonicalHash(value: Any?): String = sha256Hex(canonicalJson(value))

    fun parseEtagHash(etag: String?): String? {
        var raw = etag?.trim().orEmpty()
        if (raw.isEmpty()) return null
        if (raw.startsWith("W/", ignoreCase = true)) {
            raw = raw.substring(2).trim()
        }
        if (raw.length >= 2 && raw.startsWith("\"") && raw.endsWith("\"")) {
            raw = raw.substring(1, raw.length - 1)
        }
        raw = PROXY_SUFFIX.replace(raw, "")
        if (!raw.startsWith("nd1-")) return null
        val hex = raw.substring(4).lowercase()
        return if (HEX_64.matches(hex)) hex else null
    }

    fun applyDelta(base: Any?, patch: Any?): Any? {
        if (patch !is JSONObject || !patch.has(DELTA_TAG)) return patch ?: JSONObject.NULL
        val op = patch.opt(DELTA_TAG) as? String ?: return patch
        return when (op) {
            "v" -> if (patch.has("v")) (patch.opt("v") ?: JSONObject.NULL) else JSONObject.NULL
            "o" -> applyObjectDelta(base, patch)
            "a" -> applyArrayDelta(base, patch)
            else -> null
        }
    }

    private fun applyObjectDelta(base: Any?, patch: JSONObject): JSONObject? {
        if (base !is JSONObject) return null
        val out = JSONObject()
        val baseKeys = base.keys()
        while (baseKeys.hasNext()) {
            val k = baseKeys.next()
            out.put(k, base.get(k))
        }
        if (patch.has("r")) {
            val removed = patch.optJSONArray("r") ?: return null
            for (i in 0 until removed.length()) {
                val key = removed.opt(i) as? String ?: return null
                out.remove(key)
            }
        }
        if (patch.has("s")) {
            val sets = patch.optJSONObject("s") ?: return null
            val setKeys = sets.keys()
            while (setKeys.hasNext()) {
                val key = setKeys.next()
                val current = if (out.has(key)) out.get(key) else JSONObject.NULL
                val merged = applyDelta(current, sets.get(key)) ?: return null
                out.put(key, merged)
            }
        }
        return out
    }

    private fun applyArrayDelta(base: Any?, patch: JSONObject): JSONArray? {
        if (base !is JSONArray) return null
        val keyField = (patch.opt("k") as? String)?.takeIf { it.isNotEmpty() } ?: "id"
        val order = ArrayList<String>(base.length())
        val byId = LinkedHashMap<String, JSONObject>(base.length())
        for (i in 0 until base.length()) {
            val item = base.optJSONObject(i) ?: return null
            val id = item.opt(keyField) as? String ?: return null
            if (id.isEmpty()) return null
            order.add(id)
            byId[id] = item
        }

        val removedSet = HashSet<String>()
        if (patch.has("r")) {
            val removed = patch.optJSONArray("r") ?: return null
            for (i in 0 until removed.length()) {
                val id = removed.opt(i) as? String ?: return null
                removedSet.add(id)
                byId.remove(id)
            }
        }
        val nextOrder = order.filterTo(ArrayList()) { it !in removedSet }

        if (patch.has("u")) {
            val updates = patch.optJSONObject("u") ?: return null
            val ids = updates.keys()
            while (ids.hasNext()) {
                val id = ids.next()
                val current = byId[id] ?: return null
                val merged = applyDelta(current, updates.get(id)) as? JSONObject ?: return null
                byId[id] = merged
            }
        }

        if (patch.has("a")) {
            val added = patch.optJSONArray("a") ?: return null
            for (i in 0 until added.length()) {
                val item = added.optJSONObject(i) ?: return null
                val id = item.opt(keyField) as? String ?: return null
                if (id.isEmpty()) return null
                if (id !in byId) nextOrder.add(id)
                byId[id] = item
            }
        }

        val finalOrder: List<String> = if (patch.has("o")) {
            val explicit = patch.optJSONArray("o") ?: return null
            ArrayList<String>(explicit.length()).also { list ->
                for (i in 0 until explicit.length()) {
                    val id = explicit.opt(i) as? String ?: return null
                    list.add(id)
                }
            }
        } else {
            nextOrder
        }

        val result = JSONArray()
        for (id in finalOrder) {
            val item = byId[id] ?: return null
            result.put(item)
        }
        return result
    }

    private fun appendCanonical(value: Any?, out: StringBuilder) {
        when (value) {
            null, JSONObject.NULL -> out.append("null")
            is Boolean -> out.append(if (value) "true" else "false")
            is Byte, is Short, is Int, is Long -> out.append(value.toString())
            is Number -> out.append(formatNumber(value.toDouble()))
            is String -> appendEscapedString(value, out)
            is JSONArray -> {
                out.append('[')
                for (i in 0 until value.length()) {
                    if (i > 0) out.append(',')
                    appendCanonical(value.get(i), out)
                }
                out.append(']')
            }
            is JSONObject -> {
                out.append('{')
                val keys = ArrayList<String>()
                val it = value.keys()
                while (it.hasNext()) keys.add(it.next())
                keys.sort()
                for (i in keys.indices) {
                    if (i > 0) out.append(',')
                    val key = keys[i]
                    appendEscapedString(key, out)
                    out.append(':')
                    appendCanonical(value.get(key), out)
                }
                out.append('}')
            }
            else -> out.append("null")
        }
    }

    /** RFC 8785-aligned decimal/scientific formatter matching TS and Swift byte-for-byte. */
    fun formatNumber(value: Double): String {
        if (!value.isFinite()) return "null"
        if (value == 0.0) return "0"
        if (truncate(value) == value && abs(value) <= MAX_SAFE_INTEGER) {
            return value.toLong().toString()
        }
        val raw = value.toString().lowercase()
        val sign = if (raw.startsWith("-")) "-" else ""
        val unsigned = if (sign.isEmpty()) raw else raw.substring(1)
        val eIdx = unsigned.indexOf('e')
        val mantissa = if (eIdx >= 0) unsigned.substring(0, eIdx) else unsigned
        var exp = if (eIdx >= 0) unsigned.substring(eIdx + 1).toIntOrNull() ?: 0 else 0
        val dotIdx = mantissa.indexOf('.')
        var digits = if (dotIdx >= 0) {
            exp -= mantissa.length - dotIdx - 1
            mantissa.substring(0, dotIdx) + mantissa.substring(dotIdx + 1)
        } else {
            mantissa
        }
        digits = digits.trimStart('0')
        val preTrim = digits.length
        digits = digits.trimEnd('0')
        exp += preTrim - digits.length
        if (digits.isEmpty()) return "0"

        val n = digits.length
        val k = exp + n
        val sciExp = k - 1
        if (sciExp in -6..20) {
            return when {
                k <= 0 -> "${sign}0.${"0".repeat(-k)}$digits"
                k >= n -> "$sign$digits${"0".repeat(k - n)}"
                else -> "$sign${digits.substring(0, k)}.${digits.substring(k)}"
            }
        }
        val head = if (n == 1) digits else "${digits[0]}.${digits.substring(1)}"
        return "$sign${head}e$sciExp"
    }

    private fun appendEscapedString(value: String, out: StringBuilder) {
        out.append('"')
        var i = 0
        while (i < value.length) {
            val ch = value[i]
            when (val code = ch.code) {
                0x22 -> out.append("\\\"")
                0x5C -> out.append("\\\\")
                0x08 -> out.append("\\b")
                0x0C -> out.append("\\f")
                0x0A -> out.append("\\n")
                0x0D -> out.append("\\r")
                0x09 -> out.append("\\t")
                in 0x00 until 0x20 -> {
                    out.append("\\u00")
                    out.append("0123456789abcdef"[code ushr 4])
                    out.append("0123456789abcdef"[code and 0x0F])
                }
                else -> when {
                    Character.isHighSurrogate(ch) -> {
                        if (i + 1 < value.length && Character.isLowSurrogate(value[i + 1])) {
                            out.append(ch).append(value[++i])
                        } else out.append('\uFFFD')
                    }
                    Character.isLowSurrogate(ch) -> out.append('\uFFFD')
                    else -> out.append(ch)
                }
            }
            i++
        }
        out.append('"')
    }
}

/** Shared eligibility, URL normalization, and revocation-subtree rules matching `api/src/lib/native-delta/policy.ts`. */
internal object NativeDeltaPolicy {
    private val TABLE_QUERY_REGEX = Regex("^/api/v1/tables/[^/]+/query$")
    private val EXCLUDED_PREFIXES = listOf(
        "/api/admin", "/api/v1/admin", "/api/v1/billing", "/api/v1/billing-platform",
        "/api/v1/ops", "/api/v1/platform", "/api/v1/audit-log", "/api/v1/ledger", "/api/v1/usage",
        "/api/v1/safeguarding", "/api/v1/supervision", "/api/v1/workflows/audit-log",
        "/api/v1/workflows/secrets", "/api/v1/workflows/approvals", "/api/v1/identity/safeguarding",
        "/api/v1/identity/supervision", "/api/v1/integrations/admin",
        "/api/v1/finance", "/api/auth", "/api/health", "/api/attachments",
        "/api/v1/comms/mail", "/api/v1/comms/gmail", "/api/v1/comms/google", "/api/v1/gmail",
        "/api/v1/comms/agent-email", "/api/v1/comms/mailbox", "/api/v1/comms/mailbox-connections",
        "/api/v1/comms/mailbox-shares", "/api/v1/comms/connections", "/api/v1/comms/whatsapp",
        "/api/v1/comms/meta/connect", "/api/v1/comms/meta/status", "/api/v1/comms/providers",
        "/api/v1/comms/import-sources", "/api/v1/comms/customer-imports", "/api/v1/comms/sms-administration",
        "/api/v1/tasks/shared-boards", "/api/v1/tasks/shared",
        "/api/v1/integrations/deeptest", "/api/v1/integrations/mcp/agent-access", "/api/v1/mcp/agent-access",
        "/api/executor-pairing", "/api/v1/executors/executor-access-changes",
        "/api/v1/executors/executor-sessions", "/api/v1/executors/retained-t3-import",
        "/api/v1/executors/t3/environments", "/api/v1/executors/t3/execution",
        "/api/v1/executors/dev/machines/t3-sessions", "/api/v1/executors/dev/machines/t3-connect",
        "/api/v1/t3/environments", "/api/v1/executors/dev/builds", "/api/v1/dev/builds",
        "/api/v1/messaging/search", "/api/v1/messaging/messages/search",
    )
    private val EXCLUDED_PATTERNS = listOf(
        Regex("^/api/v1/messaging/alerts$"),
        Regex("^/api/v1/knowledge/pages/[^/]+/public-link$"),
        Regex("^/api/v1/messaging/channels/[^/]+/call$"),
        Regex("^/api/v1/messaging/channels/[^/]+/messages/search$"),
        Regex("^/api/v1/identity/(?:people|channels)/[^/]+/supervision(?:/|$)"),
        Regex("^/api/v1/identity/accounts/[^/]+/mail-(?:sync|automation)(?:/|$)"),
        Regex("^/api/v1/comms/agents/[^/]+/mailbox(?:/|$)"),
        Regex("^/api/v1/comms/crm/.*/relations/pending(?:/|$)"),
        Regex("^/api/v1/integrations/mcp/instances/[^/]+/credentials(?:/|$)"),
        Regex("^/api/v1/executors/browser-sessions/[^/]+/screenshot$"),
        Regex("^/api/v1/executors/[^/]+/(?:coding-sessions|t3-sessions|monitor)(?:/|$)"),
        Regex("^/api/v1/executors/[^/]+/(?:access|pairing-pending)$"),
        Regex("^/api/v1/executors/dev/work/[^/]+(?:/|$)"),
        Regex("^/api/v1/comms/conversations/[^/]+/draft-approval$"),
        Regex("^/api/v1/comms/approvals/[^/]+/draft$"),
        Regex("^/api/v1/workflows/triggers/[^/]+/history/[^/]+/evidence$"),
        Regex("/attachments/[^/]+(?:/(?:download|content|raw|preview|thumbnail))?$"),
        Regex("/thumbnail$"),
        Regex("/export$"),
    )

    fun isTableQuery(path: String, method: String): Boolean =
        method.equals("POST", ignoreCase = true) && TABLE_QUERY_REGEX.matches(path.substringBefore('?'))

    fun isReadOnlyPost(path: String, method: String): Boolean {
        if (!method.equals("POST", ignoreCase = true)) return false
        if (isTableQuery(path, method)) return true
        return path.substringBefore('?') == "/api/v1/knowledge/search"
    }

    fun isCacheable(path: String, method: String = "GET"): Boolean {
        val rawClean = path.substringBefore('?')
        val query = path.substringAfter('?', "")
        val clean = if (rawClean.contains('%')) {
            runCatching { java.net.URLDecoder.decode(rawClean.replace("+", "%2B"), "UTF-8") }.getOrNull() ?: return false
        } else rawClean
        if (!clean.startsWith("/api/")) return false
        val lowerRaw = rawClean.lowercase()
        if (rawClean != clean && (lowerRaw.contains("%2f") || lowerRaw.contains("%5c") || lowerRaw.contains("%2e"))) {
            return false
        }
        val upper = method.uppercase()
        if (upper != "GET" && !isReadOnlyPost(clean, upper)) return false
        for (prefix in EXCLUDED_PREFIXES) {
            if (clean == prefix || clean.startsWith("$prefix/")) return false
        }
        for (pattern in EXCLUDED_PATTERNS) {
            if (pattern.containsMatchIn(clean)) return false
        }
        if (
            clean.endsWith("/stream") || clean.endsWith("/events") || clean.endsWith("/live") ||
            clean.endsWith("/live-draft") ||
            clean == "/api/v1/messaging/activity" || clean.endsWith("/avatar") || clean.endsWith("/download")
        ) return false
        if (query.contains("updatedSince=") || query.contains("afterSeq=")) return false
        return true
    }

    fun normalizePath(path: String): String {
        val qIdx = path.indexOf('?')
        if (qIdx < 0) return path
        val clean = path.substring(0, qIdx)
        val query = path.substring(qIdx + 1)
        if (query.isEmpty()) return clean
        val pairs = query.split('&').filter { it.isNotEmpty() }.map { part ->
            val eq = part.indexOf('=')
            val rawK = if (eq >= 0) part.substring(0, eq) else part
            val rawV = if (eq >= 0) part.substring(eq + 1) else ""
            val k = runCatching { java.net.URLDecoder.decode(rawK, "UTF-8") }.getOrDefault(rawK)
            val v = runCatching { java.net.URLDecoder.decode(rawV, "UTF-8") }.getOrDefault(rawV)
            k to v
        }.sortedWith(compareBy<Pair<String, String>> { it.first }.thenBy { it.second })
        if (pairs.isEmpty()) return clean
        val encoded = pairs.joinToString("&") { (k, v) ->
            "${java.net.URLEncoder.encode(k, "UTF-8").replace("+", "%20")}=${java.net.URLEncoder.encode(v, "UTF-8").replace("+", "%20")}"
        }
        return "$clean?$encoded"
    }

    fun revocationSubtreePrefixes(rawPath: String): List<String> {
        val clean = rawPath.substringBefore('?')
        val parts = clean.split('/').filter { it.isNotEmpty() }
        if (parts.size < 4 || parts[0] != "api" || parts[1] != "v1") return emptyList()
        if (parts[2] == "tasks" && parts[3] == "projects" && parts.size >= 5) {
            val pid = parts[4]
            if (parts.size >= 7 && parts[5] == "boards") {
                val bid = parts[6]
                return listOf("|/api/v1/tasks/projects/$pid/boards/$bid", "boardId=$bid")
            }
            return listOf("|/api/v1/tasks/projects/$pid", "project=$pid", "projectId=$pid")
        }
        if (parts[2] == "tasks" && parts.size >= 4 && parts[3] != "projects" && parts[3] != "shared-boards") {
            return listOf("|/api/v1/tasks/${parts[3]}")
        }
        if (parts[2] == "messaging" && parts.size >= 5 && (parts[3] == "channels" || parts[3] == "threads")) {
            return listOf("|/api/v1/messaging/${parts[3]}/${parts[4]}")
        }
        if (parts[2] == "knowledge" && parts.size >= 5 && (parts[3] == "spaces" || parts[3] == "pages")) {
            return listOf("|/api/v1/knowledge/${parts[3]}/${parts[4]}")
        }
        if (parts[2] == "tables" && parts.size >= 4) return listOf("|/api/v1/tables/${parts[3]}")
        if (parts[2] == "integrations" && parts.size >= 5 && parts[3] == "dashboards") {
            return listOf("|/api/v1/integrations/dashboards/${parts[4]}")
        }
        if (parts[2] == "comms" && parts.size >= 5 &&
            parts[3] in setOf("conversations", "contacts", "contact-lists", "outbox")) {
            return listOf("|/api/v1/comms/${parts[3]}/${parts[4]}")
        }
        if (parts[2] == "executors" && parts.size >= 6 && parts[3] == "dev" && parts[4] == "machines") {
            return listOf("|/api/v1/executors/dev/machines/${parts[5]}")
        }
        return emptyList()
    }
}
