package works.nessie.chat

import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/**
 * Team- and principal-scoped persistent + in-memory delta read cache for native Android screens
 * (covering both Jetpack Compose and React Native via `NessieChatModule`).
 *
 * Strictly isolated per `(origin, userId, organizationId, teamId)` on disk and per `generation`
 * for short-window dedupe. Excludes admin/operator routes, privacy-sensitive Finance routes,
 * auth, Connected Mail, secret/capability-token routes, Dev secret/cursor routes, and live streams.
 */
internal class NativeReadCache(private var diskRoot: File? = null) {
    internal data class Record(
        val json: String,
        val etag: String?,
        val deltaBase: String?,
        val contentHash: String?,
        val syncAt: String?,
        val storedAtMs: Long,
        val generation: String,
    )

    private data class Key(val scope: String, val requestKey: String)

    private val lock = Any()
    private val diskExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "nessie-read-cache-disk").apply { isDaemon = true }
    }
    private val entries = LinkedHashMap<Key, Record>(64, 0.75f, true)
    private val knownDiskMisses = mutableSetOf<Key>()
    private val lastMutationAt = mutableMapOf<String, Long>()
    private val lastSyncAt = mutableMapOf<String, String>()
    private var memoryBytes = 0L
    private var epoch = 1L
    /** Null until the app's session names its teams. */
    private var kept: Set<String>? = null

    fun currentEpoch(): Long = synchronized(lock) { epoch }

    fun configureDiskRoot(root: File) {
        val initialized = synchronized(lock) {
            if (diskRoot == null) { diskRoot = root; true } else false
        }
        if (initialized) diskExecutor.execute { sweepExpiredDiskScopes() }
    }

    /** Never wait for disk while composing a returning screen. */
    fun memoryRecord(scope: String, path: String): Record? {
        val requestKey = makeRequestKey(path, "GET", null) ?: return null
        return synchronized(lock) { if (scope.isNotEmpty() && holds(scope)) entries[Key(scope, requestKey)] else null }
    }

    fun record(scope: String, path: String, method: String = "GET", bodyJson: String? = null): Record? {
        if (scope.isEmpty()) return null
        val requestKey = makeRequestKey(path, method, bodyJson) ?: return null
        val key = Key(scope, requestKey)
        val startEpoch = synchronized(lock) {
            if (!holds(scope)) return null
            entries[key]?.let { return it }
            if (key in knownDiskMisses) return null
            epoch
        }
        val loaded = diskExecutor.submit<Record?> { loadFromDisk(scope, requestKey) }.get()
        if (loaded == null) {
            synchronized(lock) { if (epoch == startEpoch) knownDiskMisses.add(key) }
            return null
        }
        synchronized(lock) { if (epoch == startEpoch) { knownDiskMisses.remove(key); insertMemory(key, loaded) } }
        return loaded
    }

    fun freshRecord(
        scope: String, generation: String, path: String, method: String = "GET", bodyJson: String? = null,
        nowMs: Long = System.currentTimeMillis(),
    ): Record? {
        if (scope.isEmpty() || generation.isEmpty()) return null
        val requestKey = makeRequestKey(path, method, bodyJson) ?: return null
        val key = Key(scope, requestKey)
        return synchronized(lock) {
            val entry = entries[key] ?: return@synchronized null
            if (entry.generation != generation) return@synchronized null
            val mutated = lastMutationAt[generation] ?: 0L
            if (mutated >= entry.storedAtMs) return@synchronized null
            if (nowMs - entry.storedAtMs in 0L until FRESH_WINDOW_MS) entry else null
        }
    }

    fun store(
        scope: String, generation: String, path: String, method: String = "GET", bodyJson: String? = null,
        json: String, etag: String? = null, deltaBase: String? = null, contentHash: String? = null,
        syncAt: String? = null, nowMs: Long = System.currentTimeMillis(), expectedEpoch: Long? = null,
    ) {
        if (scope.isEmpty()) return
        val requestKey = makeRequestKey(path, method, bodyJson) ?: return
        val resolvedHash = contentHash ?: NativeDeltaCodec.parseEtagHash(etag)
        val record = Record(
            json = json, etag = etag, deltaBase = deltaBase, contentHash = resolvedHash,
            syncAt = syncAt, storedAtMs = nowMs, generation = generation,
        )
        val key = Key(scope, requestKey)
        val writeEpoch = synchronized(lock) {
            if (!holds(scope) || expectedEpoch != null && epoch != expectedEpoch) return
            val existing = entries[key]
            if (existing != null && existing.storedAtMs > nowMs) return
            knownDiskMisses.remove(key)
            insertMemory(key, record)
            epoch
        }
        diskExecutor.execute {
            if (synchronized(lock) { epoch == writeEpoch }) saveToDisk(scope, requestKey, record)
        }
    }

    fun touch(
        scope: String, generation: String, path: String, method: String = "GET", bodyJson: String? = null,
        deltaBase: String? = null, syncAt: String? = null, expectedEtag: String? = null, expectedHash: String? = null,
        nowMs: Long = System.currentTimeMillis(), expectedEpoch: Long? = null,
    ): String? {
        if (scope.isEmpty()) return null
        val requestKey = makeRequestKey(path, method, bodyJson) ?: return null
        val existing = record(scope, path, method, bodyJson) ?: return null
        if (expectedHash != null && existing.contentHash != null && expectedHash != existing.contentHash) {
            return existing.json
        }
        if (expectedEtag != null && existing.etag != null && expectedEtag != existing.etag) {
            return existing.json
        }
        val updated = existing.copy(
            deltaBase = deltaBase ?: existing.deltaBase,
            syncAt = syncAt ?: existing.syncAt,
            storedAtMs = nowMs,
            generation = generation,
        )
        val key = Key(scope, requestKey)
        val writeEpoch = synchronized(lock) {
            if (!holds(scope) || expectedEpoch != null && epoch != expectedEpoch) return updated.json
            insertMemory(key, updated)
            epoch
        }
        diskExecutor.execute {
            if (synchronized(lock) { epoch == writeEpoch }) saveToDisk(scope, requestKey, updated)
        }
        return updated.json
    }

    fun resolveDeltaResponse(
        scope: String, generation: String, path: String, method: String, bodyJson: String?, status: Int,
        etag: String?, deltaHash: String?, deltaBase: String?, deltaMode: String?, baseHash: String?,
        syncAt: String?, responseBody: String, cached: Record?,
        nowMs: Long = System.currentTimeMillis(), expectedEpoch: Long? = null,
    ): String? {
        val mode = deltaMode?.lowercase()
        val targetHash = deltaHash?.takeIf { it.isNotEmpty() } ?: NativeDeltaCodec.parseEtagHash(etag)

        if (status == 304 || mode == "not-modified") {
            if (cached == null) return null
            return touch(
                scope = scope, generation = generation, path = path, method = method,
                bodyJson = bodyJson, deltaBase = deltaBase, syncAt = syncAt,
                expectedEtag = cached.etag, expectedHash = cached.contentHash,
                nowMs = nowMs, expectedEpoch = expectedEpoch,
            )
        }

        if (mode == "patch") {
            if (cached == null) return null
            if (!baseHash.isNullOrEmpty() && !cached.contentHash.isNullOrEmpty() && baseHash != cached.contentHash) {
                evict(scope, path, method, bodyJson)
                return null
            }
            val merged = runCatching {
                val baseVal = NativeDeltaCodec.parseJson(cached.json)
                val patchVal = NativeDeltaCodec.parseJson(responseBody)
                NativeDeltaCodec.applyDelta(baseVal, patchVal)
            }.getOrNull()
            if (merged == null) {
                evict(scope, path, method, bodyJson)
                return null
            }
            val canonical = NativeDeltaCodec.canonicalJson(merged)
            val mergedHash = NativeDeltaCodec.sha256Hex(canonical)
            if (targetHash != null && targetHash != mergedHash) {
                evict(scope, path, method, bodyJson)
                return null
            }
            val effectiveEtag = etag ?: "W/\"nd1-$mergedHash\""
            store(
                scope = scope, generation = generation, path = path, method = method, bodyJson = bodyJson,
                json = canonical, etag = effectiveEtag, deltaBase = deltaBase,
                contentHash = mergedHash, syncAt = syncAt, nowMs = nowMs, expectedEpoch = expectedEpoch,
            )
            return canonical
        }

        if (isCacheable(path, method) && responseBody.isNotBlank()) {
            val effectiveEtag = etag ?: targetHash?.let { "W/\"nd1-$it\"" }
            store(
                scope = scope, generation = generation, path = path, method = method, bodyJson = bodyJson,
                json = responseBody, etag = effectiveEtag, deltaBase = deltaBase,
                contentHash = targetHash, syncAt = syncAt, nowMs = nowMs, expectedEpoch = expectedEpoch,
            )
        }
        return responseBody
    }

    fun evict(scope: String, path: String, method: String = "GET", bodyJson: String? = null) {
        if (scope.isEmpty()) return
        val requestKey = makeRequestKey(path, method, bodyJson) ?: return
        val key = Key(scope, requestKey)
        synchronized(lock) { entries.remove(key) }
        diskExecutor.execute { diskFile(scope, requestKey)?.delete() }
    }

    fun evictSubtree(scope: String, path: String, method: String = "GET", bodyJson: String? = null) {
        evict(scope, path, method, bodyJson)
        if (scope.isEmpty()) return
        val prefixes = revocationSubtreePrefixes(path)
        if (prefixes.isEmpty()) return
        synchronized(lock) {
            epoch++
            dropMemory { key, _ -> key.scope == scope && prefixes.any { key.requestKey.contains(it) } }
            knownDiskMisses.clear()
        }
        diskExecutor.execute { removeDiskMatching(scope, prefixes) }
    }

    fun noteMutation(generation: String, nowMs: Long = System.currentTimeMillis()) {
        if (generation.isEmpty()) return
        synchronized(lock) { lastMutationAt[generation] = nowMs }
    }

    fun lastMutationMs(generation: String): Long {
        if (generation.isEmpty()) return 0L
        return synchronized(lock) { lastMutationAt[generation] ?: 0L }
    }

    fun retire(generation: String) {
        if (generation.isEmpty()) return
        synchronized(lock) {
            dropMemory { key, record -> record.generation == generation || key.scope == generation }
            lastMutationAt.remove(generation)
        }
    }

    fun retireScope(scope: String, generation: String = "") {
        if (scope.isEmpty()) return
        synchronized(lock) {
            epoch++
            dropMemory { key, record ->
                key.scope == scope || generation.isNotEmpty() && record.generation == generation
            }
            if (generation.isNotEmpty()) lastMutationAt.remove(generation)
            knownDiskMisses.removeAll { it.scope == scope }
            lastSyncAt.keys.removeAll { it.startsWith("$scope|") }
        }
        diskExecutor.submit { scopeDirectory(scope)?.deleteRecursively() }.get()
    }

    /** Reads of any other scope go from memory and disk, and none of them may come back. */
    fun keepOnly(scopes: Set<String>) {
        synchronized(lock) {
            kept = scopes
            epoch++
            dropMemory { key, _ -> key.scope !in scopes }
            knownDiskMisses.removeAll { it.scope !in scopes }
            lastSyncAt.keys.removeAll { held -> scopes.none { held.startsWith("$it|") } }
        }
        diskExecutor.submit {
            val names = scopes.map(NativeDeltaCodec::sha256Hex)
            synchronized(lock) { diskRoot }?.listFiles()?.filter { it.name !in names }?.forEach(File::deleteRecursively)
        }.get()
    }

    fun recordSyncAt(scope: String, path: String, syncAt: String?) {
        if (scope.isEmpty() || syncAt.isNullOrEmpty()) return
        val normalized = normalizePath(path)
        synchronized(lock) { lastSyncAt["$scope|$normalized"] = syncAt }
    }

    fun syncAt(scope: String, path: String): String? {
        if (scope.isEmpty()) return null
        val normalized = normalizePath(path)
        synchronized(lock) { lastSyncAt["$scope|$normalized"] }?.let { return it }
        return record(scope, path)?.syncAt
    }

    fun clear() {
        synchronized(lock) {
            epoch++
            entries.clear()
            knownDiskMisses.clear()
            memoryBytes = 0L
            lastMutationAt.clear()
            lastSyncAt.clear()
        }
    }

    /** Drops in-memory copies while preserving disk persistence and epoch. */
    fun trimMemory() {
        synchronized(lock) {
            entries.clear()
            knownDiskMisses.clear()
            memoryBytes = 0L
        }
    }

    fun clearAllDisk() {
        clear()
        diskExecutor.submit {
            val root = synchronized(lock) { diskRoot }
            root?.deleteRecursively()
        }.get()
    }

    fun flushDiskForTesting() {
        diskExecutor.submit {}.get()
    }

    /** Asked with the lock held. */
    private fun holds(scope: String) = kept?.contains(scope) != false

    private fun dropMemory(leaves: (Key, Record) -> Boolean) {
        entries.entries.removeAll { (key, record) ->
            val hit = leaves(key, record)
            if (hit) memoryBytes = (memoryBytes - record.json.length.toLong()).coerceAtLeast(0L)
            hit
        }
    }

    private fun insertMemory(key: Key, record: Record) {
        entries.remove(key)?.let { memoryBytes = (memoryBytes - it.json.length.toLong()).coerceAtLeast(0L) }
        entries[key] = record
        memoryBytes += record.json.length.toLong()
        while (entries.size > MAX_MEMORY_ENTRIES || (memoryBytes > MAX_MEMORY_BYTES && entries.size > 1)) {
            val oldest = entries.entries.iterator().next()
            entries.remove(oldest.key)
            memoryBytes = (memoryBytes - oldest.value.json.length.toLong()).coerceAtLeast(0L)
        }
    }

    private fun scopeDirectory(scope: String): File? {
        val root = synchronized(lock) { diskRoot } ?: return null
        return File(root, NativeDeltaCodec.sha256Hex(scope))
    }

    private fun diskFile(scope: String, requestKey: String): File? =
        scopeDirectory(scope)?.let { File(it, "${NativeDeltaCodec.sha256Hex(requestKey)}.json") }

    private fun loadFromDisk(scope: String, requestKey: String): Record? {
        val file = diskFile(scope, requestKey) ?: return null
        if (!file.isFile) return null
        val envelope = runCatching { JSONObject(file.readText(Charsets.UTF_8)) }.getOrNull() ?: run {
            file.delete()
            return null
        }
        if (envelope.optInt("version") != DISK_VERSION) {
            file.delete()
            return null
        }
        val storedAtEpochMs = envelope.optLong("storedAtEpochMs", 0L)
        val nowMs = System.currentTimeMillis()
        if (nowMs - storedAtEpochMs > MAX_DISK_AGE_MS || storedAtEpochMs > nowMs + 300_000L) {
            file.delete()
            return null
        }
        val json = envelope.optString("json", "")
        if (json.isEmpty() || runCatching { NativeDeltaCodec.parseJson(json) }.isFailure) {
            file.delete()
            return null
        }
        return Record(
            json = json,
            etag = envelope.optString("etag", "").ifEmpty { null },
            deltaBase = envelope.optString("deltaBase", "").ifEmpty { null },
            contentHash = envelope.optString("contentHash", "").ifEmpty { null },
            syncAt = envelope.optString("syncAt", "").ifEmpty { null },
            storedAtMs = 0L,
            generation = "",
        )
    }

    private fun saveToDisk(scope: String, requestKey: String, record: Record) {
        val dir = scopeDirectory(scope) ?: return
        val file = diskFile(scope, requestKey) ?: return
        val bytes = record.json.toByteArray(Charsets.UTF_8)
        if (bytes.size > MAX_ENTRY_BYTES) {
            file.delete()
            return
        }
        val contentHash = record.contentHash ?: runCatching {
            NativeDeltaCodec.canonicalHash(NativeDeltaCodec.parseJson(record.json))
        }.getOrNull()
        val envelope = JSONObject()
            .put("version", DISK_VERSION)
            .put("requestKey", requestKey)
            .put("etag", record.etag ?: JSONObject.NULL)
            .put("deltaBase", record.deltaBase ?: JSONObject.NULL)
            .put("contentHash", contentHash ?: JSONObject.NULL)
            .put("syncAt", record.syncAt ?: JSONObject.NULL)
            .put("storedAtEpochMs", System.currentTimeMillis())
            .put("json", record.json)
        runCatching {
            if (!dir.exists()) dir.mkdirs()
            val tmp = File(dir, "${file.name}.tmp")
            tmp.writeText(envelope.toString(), Charsets.UTF_8)
            if (!tmp.renameTo(file)) {
                file.writeText(envelope.toString(), Charsets.UTF_8)
                tmp.delete()
            }
            pruneScopeDirectoryIfNeeded(dir)
        }
    }

    private fun removeDiskMatching(scope: String, substrings: List<String>) {
        val dir = scopeDirectory(scope) ?: return
        val files = dir.listFiles() ?: return
        for (file in files) {
            if (!file.isFile || !file.name.endsWith(".json")) continue
            val reqKey = runCatching { JSONObject(file.readText(Charsets.UTF_8)).optString("requestKey", "") }
                .getOrNull().orEmpty()
            if (reqKey.isNotEmpty() && substrings.any { reqKey.contains(it) }) {
                file.delete()
            }
        }
    }

    private fun pruneScopeDirectoryIfNeeded(dir: File) {
        val files = dir.listFiles()?.filter { it.isFile && it.name.endsWith(".json") } ?: return
        var totalBytes = files.sumOf { it.length() }
        var remaining = files.size
        if (remaining <= MAX_DISK_ENTRIES_PER_SCOPE && totalBytes <= MAX_DISK_BYTES_PER_SCOPE) return
        for (file in files.sortedBy { it.lastModified() }) {
            if (remaining <= MAX_DISK_ENTRIES_PER_SCOPE && totalBytes <= MAX_DISK_BYTES_PER_SCOPE) break
            val size = file.length()
            if (file.delete()) {
                remaining--
                totalBytes -= size
            }
        }
    }

    private fun sweepExpiredDiskScopes() {
        val root = synchronized(lock) { diskRoot } ?: return
        val cutoff = System.currentTimeMillis() - MAX_DISK_AGE_MS
        root.listFiles()?.forEach { dir ->
            if (!dir.isDirectory) return@forEach
            var remaining = 0
            dir.listFiles()?.forEach { file ->
                if (!file.isFile) return@forEach
                if (file.name.endsWith(".tmp") || file.lastModified() < cutoff) file.delete() else remaining++
            }
            if (remaining == 0) dir.delete()
        }
    }

    companion object {
        val shared = NativeReadCache()

        private const val DISK_VERSION = 1
        private const val MAX_MEMORY_ENTRIES = 48
        private const val MAX_MEMORY_BYTES = 3L * 1024L * 1024L
        private const val MAX_DISK_ENTRIES_PER_SCOPE = 500
        private const val MAX_DISK_BYTES_PER_SCOPE = 64L * 1024L * 1024L
        private const val MAX_ENTRY_BYTES = 2 * 1024 * 1024
        private const val MAX_DISK_AGE_MS = 7L * 24L * 60L * 60L * 1000L
        private const val FRESH_WINDOW_MS = 3_000L

        fun isTableQuery(path: String, method: String): Boolean = NativeDeltaPolicy.isTableQuery(path, method)
        fun isReadOnlyPost(path: String, method: String): Boolean = NativeDeltaPolicy.isReadOnlyPost(path, method)
        fun isCacheable(path: String, method: String = "GET"): Boolean = NativeDeltaPolicy.isCacheable(path, method)
        fun normalizePath(path: String): String = NativeDeltaPolicy.normalizePath(path)

        fun makeRequestKey(path: String, method: String = "GET", bodyJson: String? = null): String? {
            val upper = method.uppercase()
            if (!isCacheable(path, upper)) return null
            val normalized = normalizePath(path)
            if (upper == "GET") return if (bodyJson.isNullOrEmpty()) "GET|$normalized" else null
            val bodyHash = if (bodyJson.isNullOrBlank()) "" else {
                val parsed = runCatching { NativeDeltaCodec.parseJson(bodyJson) }.getOrNull()
                NativeDeltaCodec.canonicalHash(parsed)
            }
            return "$upper|$normalized|$bodyHash"
        }

        private fun revocationSubtreePrefixes(clean: String): List<String> =
            NativeDeltaPolicy.revocationSubtreePrefixes(clean)
    }
}
