package works.nessie.chat

/**
 * Whose documents an address is browsing, which decides the addresses of the rows under it.
 * The same rules live in ios/Docs/DocsPlace.swift.
 */
internal sealed class DocsOwner {
    data class Space(val spaceId: String) : DocsOwner()
    data class Project(val id: String) : DocsOwner()
    data class ProjectSpace(val id: String, val spaceId: String) : DocsOwner()
    data class Agent(val id: String) : DocsOwner()

    val projectId: String?
        get() = when (this) {
            is Project -> id
            is ProjectSpace -> id
            is Space, is Agent -> null
        }

    /** The address of a page under this owner, in the form the web writes: every folder on the way, then the page. */
    fun address(spaceId: String, chain: List<String>): String {
        val base = when (this) {
            is Space -> "/knowledge-base/spaces/" + DocsPlace.segment(spaceId)
            is Agent -> "/knowledge-base/agents/" + DocsPlace.segment(id)
            is Project -> "/projects/${DocsPlace.segment(id)}/docs/spaces/${DocsPlace.segment(spaceId)}"
            is ProjectSpace -> "/projects/${DocsPlace.segment(id)}/docs/spaces/${DocsPlace.segment(spaceId)}"
        }
        if (chain.isEmpty()) return base
        return base + "/items/" + chain.joinToString("/") { DocsPlace.segment(it) }
    }
}

/** One saved version an address asks for. Only a file is pinned to it, as on the web. */
internal data class DocsPin(val versionId: String, val draftRevision: String) {
    companion object {
        fun of(address: String): DocsPin? {
            val query = address.substringAfter('?', "").substringBefore('#').split('&')
                .associate { it.substringBefore('=') to it.substringAfter('=', "") }
            val version = query["versionId"].orEmpty()
            return if (version.isEmpty()) null else DocsPin(version, query["draftRevision"].orEmpty())
        }
    }
}

/** Where a Docs address points. Team tables have their own screens and are not parsed here. */
internal sealed class DocsPlace {
    object Home : DocsPlace()
    object Latest : DocsPlace()
    object SharedWithMe : DocsPlace()
    object Agents : DocsPlace()
    data class Browse(val owner: DocsOwner) : DocsPlace()
    data class Page(val pageId: String, val owner: DocsOwner?) : DocsPlace()
    data class View(val key: String) : DocsPlace()

    companion object {
        private const val PLAIN = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~"

        /** Preserve the team's path prefix and the item's already encoded segments. */
        fun teamLink(home: String, path: String): String =
            home.substringBefore('#').substringBefore('?').trimEnd('/') + path

        fun segment(value: String): String = buildString {
            for (byte in value.toByteArray(Charsets.UTF_8)) {
                val character = (byte.toInt() and 0xff).toChar()
                if (character in PLAIN) append(character) else append("%%%02X".format(byte.toInt() and 0xff))
            }
        }

        private fun decoded(value: String): String = try {
            // A plus is itself in an address path and in this app's queries, not a space.
            java.net.URLDecoder.decode(value.replace("+", "%2B"), "UTF-8")
        } catch (_: IllegalArgumentException) {
            value
        }

        /** What an address says after its question mark. */
        fun query(address: String): Map<String, String> =
            address.substringAfter('?', "").substringBefore('#').split('&').filter { it.isNotEmpty() }
                .associate { it.substringBefore('=') to decoded(it.substringAfter('=', "")) }

        /** The file an address opens in a wireframe. One that names another wireframe says nothing about this one. */
        fun packageFile(address: String, pageId: String): String? {
            val query = query(address)
            return query["wfFile"]?.takeIf { query["wfPackage"] == pageId && it.isNotEmpty() }
        }

        fun of(address: String): DocsPlace? {
            val parts = address.substringBefore('?').split('/').filter { it.isNotEmpty() }.map(::decoded)
            val query = query(address)
            return when (parts.firstOrNull()) {
                "documents" -> if (parts.size == 3) Page(parts[2], null) else null
                "knowledge-base" -> knowledge(parts, query)
                "projects" -> project(parts, query)
                else -> null
            }
        }

        private fun knowledge(parts: List<String>, query: Map<String, String>): DocsPlace? {
            if (parts.getOrNull(1) == "tables") return null
            query["pageId"]?.takeIf { it.isNotEmpty() }?.let { return Page(it, null) }
            if (parts.size == 1) {
                query["folder"]?.takeIf { it.isNotEmpty() }?.let { return Page(it, null) }
                query["spaceId"]?.takeIf { it.isNotEmpty() }?.let { return Browse(DocsOwner.Space(it)) }
                return Home
            }
            return when (parts[1]) {
                "latest" -> if (parts.size == 2) Latest else null
                "shared-with-me" -> if (parts.size == 2) SharedWithMe else null
                "views" -> if (parts.size == 3) View(parts[2]) else null
                "pages" -> if (parts.size == 3) Page(parts[2], null) else null
                "agents" -> if (parts.size == 2) Agents else owned(parts, 2, DocsOwner.Agent(parts[2]), query)
                "spaces" -> if (parts.size > 2) owned(parts, 2, DocsOwner.Space(parts[2]), query) else null
                else -> null
            }
        }

        /** `…/<owner id>` optionally followed by `items/<folder>/…/<page>`; [at] is where the owner id stands. */
        private fun owned(parts: List<String>, at: Int, owner: DocsOwner, query: Map<String, String>): DocsPlace? {
            if (parts.size == at + 1) {
                query["folder"]?.takeIf { it.isNotEmpty() }?.let { return Page(it, owner) }
                return Browse(owner)
            }
            if (parts.size < at + 3 || parts[at + 1] != "items") return null
            return Page(parts.last(), owner)
        }

        private fun project(parts: List<String>, query: Map<String, String>): DocsPlace? {
            if (parts.size < 3 || parts[2] != "docs" || parts.getOrNull(3) == "tables") return null
            val owner = DocsOwner.Project(parts[1])
            query["pageId"]?.takeIf { it.isNotEmpty() }?.let { return Page(it, owner) }
            if (parts.size == 3) {
                query["folder"]?.takeIf { it.isNotEmpty() }?.let { return Page(it, owner) }
                val space = query["spaceId"]?.takeIf { it.isNotEmpty() }
                return Browse(if (space == null) owner else DocsOwner.ProjectSpace(parts[1], space))
            }
            return when (parts[3]) {
                "spaces" -> if (parts.size > 4) {
                    owned(parts, 4, DocsOwner.ProjectSpace(parts[1], parts[4]), query)
                } else {
                    null
                }
                "folder" -> if (parts.size == 5) Page(parts[4], owner) else null
                else -> if (parts.size == 4) Page(parts[3], owner) else null
            }
        }
    }
}
