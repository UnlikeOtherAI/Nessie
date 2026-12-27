package works.nessie.chat

import androidx.compose.runtime.compositionLocalOf

internal data class PageCacheScope(val generation: String, val address: String, val owner: String)

internal val LocalPageCacheScope = compositionLocalOf<PageCacheScope?> { null }

/**
 * Generation-scoped in-memory stale-while-revalidate cache for native Android screen reads.
 * Strictly isolated per team content generation, excluded from privacy-sensitive Finance reads,
 * and cleared immediately on scope retirement, sign-out, or 401 authorization failure.
 */
internal object PageReadCache {
    private const val MAX_ENTRIES = 24
    private const val FRESH_WINDOW_MS = 3_000L
    private object OwnerSlot

    internal data class CacheKey(
        val generation: String,
        val address: String,
        val site: String,
        val key: Any?,
    )

    internal data class Entry(val value: Any?, val storedAtMs: Long)

    private val entries = LinkedHashMap<CacheKey, Entry>(64, 0.75f, true)
    private val lastMutationAt = mutableMapOf<String, Long>()

    /** Who the Admin screens last heard they are for, with its generation: Admin itself is never kept. */
    private var adminViewer: Pair<String, AdminViewer>? = null

    @Synchronized
    fun adminViewer(generation: String): AdminViewer? = adminViewer?.takeIf { it.first == generation }?.second

    @Synchronized
    fun remember(viewer: AdminViewer, generation: String) {
        if (generation.isNotEmpty()) adminViewer = generation to viewer
    }

    private val EXCLUDED_SITES = listOf(
        "Finance", "MailConversation", "DevSessionAccess", "DevDeepTest",
        "AccountsConnect", "AccountsWhatsApp", "ContactImport",
        "ClientInboxAnnotations", "ConversationCards",
    )

    /** `site` is the class of the code that reads. A build that renamed it no longer says which read it is. */
    internal fun isCacheable(scope: PageCacheScope?, site: String): Boolean {
        if (scope == null || scope.generation.isEmpty()) return false
        if (!site.startsWith("works.nessie.chat.")) return false
        if (NativeDeltaHttp.isExcludedAddress(scope.address)) return false
        if (EXCLUDED_SITES.any { site.contains(it, ignoreCase = true) }) return false
        return true
    }

    internal fun normalizeKey(key: Any?, owner: String): Any? = when {
        key == null -> null
        key == owner -> OwnerSlot
        key is Pair<*, *> -> normalizeKey(key.first, owner) to normalizeKey(key.second, owner)
        key is Triple<*, *, *> -> Triple(
            normalizeKey(key.first, owner),
            normalizeKey(key.second, owner),
            normalizeKey(key.third, owner),
        )
        key is List<*> -> key.map { normalizeKey(it, owner) }
        else -> key
    }

    internal fun buildKey(scope: PageCacheScope, site: String, key: Any?): CacheKey =
        CacheKey(scope.generation, scope.address, site, normalizeKey(key, scope.owner))

    @Synchronized
    fun get(scope: PageCacheScope?, site: String, key: Any?): Entry? {
        if (!isCacheable(scope, site)) return null
        return entries[buildKey(scope!!, site, key)]
    }

    @Synchronized
    fun isFresh(scope: PageCacheScope?, entry: Entry?, nowMs: Long = System.currentTimeMillis()): Boolean {
        if (scope == null || entry == null) return false
        val mutated = lastMutationAt[scope.generation] ?: 0L
        if (mutated >= entry.storedAtMs) return false
        return nowMs - entry.storedAtMs in 0L until FRESH_WINDOW_MS
    }

    @Synchronized
    fun put(scope: PageCacheScope?, site: String, key: Any?, value: Any?, nowMs: Long = System.currentTimeMillis()) {
        if (!isCacheable(scope, site)) return
        entries[buildKey(scope!!, site, key)] = Entry(value, nowMs)
        while (entries.size > MAX_ENTRIES) {
            val oldest = entries.entries.iterator().next().key
            entries.remove(oldest)
        }
    }

    @Synchronized
    fun evict(scope: PageCacheScope?, site: String, key: Any?) {
        if (scope == null || scope.generation.isEmpty()) return
        entries.remove(buildKey(scope, site, key))
    }

    @Synchronized
    fun noteMutation(generation: String, nowMs: Long = System.currentTimeMillis()) {
        if (generation.isEmpty()) return
        lastMutationAt[generation] = nowMs
    }

    @Synchronized
    fun retire(generation: String) {
        if (generation.isEmpty()) return
        entries.entries.removeAll { it.key.generation == generation }
        if (adminViewer?.first == generation) adminViewer = null
        lastMutationAt.remove(generation)
    }

    @Synchronized
    fun trimMemory() {
        entries.clear()
    }

    @Synchronized
    fun clear() {
        entries.clear()
        adminViewer = null
        lastMutationAt.clear()
    }
}
