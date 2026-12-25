package works.nessie.chat

import android.content.Context
import android.util.AtomicFile
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.time.Instant
import java.util.concurrent.Executors

private val transientFields = setOf("token", "credential", "proof", "ownerKey", "secret", "authorization",
    "accessToken", "screen", "stop", "requests", "runtimeRequests")
private val liveControls = setOf("canSend", "canManage", "canInteract", "canShare", "canOrganize", "canEdit",
    "canInterrupt", "canClose", "canPause", "canConfigure", "canStart", "answerable", "viewerOwns")

private fun display(value: Any?): Any? = when (value) {
    is JSONArray -> JSONArray().also { result -> for (i in 0 until value.length()) result.put(display(value.opt(i))) }
    is JSONObject -> JSONObject().also { result ->
        if (value.has("rootNames") || value.has("transcriptVersion") || value.has("bridgeReady")) result.put("restored", true)
        value.keys().forEach { k ->
            if (k !in transientFields) result.put(k, if (k in liveControls) false else display(value.opt(k)))
        }
    }
    else -> value
}

internal object DevSnapshots {
    private const val DAY = 86_400_000L
    private const val LIMIT = 32 * 1024 * 1024
    private const val KEPT = "t3"
    private const val MAX_MEMORY_ENTRIES = 160
    private const val FRESH_WINDOW_MS = 3_000L
    private const val FEATURES_FRESH_WINDOW_MS = 60_000L
    private const val PRUNE_INTERVAL = 16

    private data class MemoryEntry(val value: JSONObject, val storedAtMs: Long, val generation: String)

    private fun root(context: Context) = File(context.noBackupFilesDir, "dev-v1")
    private val memoryLock = Any()
    private val diskLock = Any()
    private val diskExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "nessie-dev-snapshots-disk").apply { isDaemon = true }
    }
    private val memory = LinkedHashMap<String, MemoryEntry>(64, 0.75f, true)
    private val savedDigests = mutableMapOf<String, String>()
    private val etags = mutableMapOf<String, String>()
    private val inFlight = mutableMapOf<String, CompletableDeferred<JSONObject>>()
    private var generation: String? = null
    private var epoch = 1L
    private var writesSincePrune = 0
    private val requests = mutableMapOf<String, Any>()

    private fun memoryKey(scope: String, path: String) = "$scope\u001f$path"
    private fun memoryKey(session: PageSession, path: String) = memoryKey(session.cacheScope, path)
    private fun freshWindowMs(path: String) =
        if (path == "/api/v1/executors/dev/features") FEATURES_FRESH_WINDOW_MS else FRESH_WINDOW_MS

    fun recordEtag(scope: String, path: String, etag: String) {
        synchronized(memoryLock) { etags[memoryKey(scope, path)] = etag }
    }

    fun etagFor(session: PageSession, path: String): String? = synchronized(memoryLock) {
        val key = memoryKey(session, path)
        if (memory.containsKey(key)) etags[key] else null
    }

    fun cachedSync(session: PageSession, path: String): JSONObject? {
        if (!session.active() || !session.allowsDeltaCache) return null
        val key = memoryKey(session, path)
        synchronized(memoryLock) { memory[key]?.value }?.let { return it }
        if (NativeReadCache.isCacheable(path)) {
            val cached = session.cachedRecord(path)?.json
            if (!cached.isNullOrBlank()) {
                return runCatching { JSONObject(cached).optJSONObject("data") }.getOrNull()
            }
        }
        return null
    }

    private fun freshSync(session: PageSession, path: String): JSONObject? {
        if (!session.active() || !session.allowsDeltaCache) return null
        val gen = session.route.generation
        if (gen.isEmpty()) return null
        val key = memoryKey(session, path)
        val mutatedAt = NativeReadCache.shared.lastMutationMs(gen)
        val now = System.currentTimeMillis()
        val window = freshWindowMs(path)
        return synchronized(memoryLock) {
            val entry = memory[key] ?: return@synchronized null
            if (entry.generation != gen || mutatedAt >= entry.storedAtMs) return@synchronized null
            if (now - entry.storedAtMs in 0L until window) entry.value else null
        }
    }

    private fun putMemory(key: String, value: JSONObject, storedAtMs: Long, gen: String, expectedEpoch: Long?): Boolean {
        return synchronized(memoryLock) {
            if (expectedEpoch != null && epoch != expectedEpoch) return@synchronized false
            memory[key] = MemoryEntry(value, storedAtMs, gen)
            while (memory.size > MAX_MEMORY_ENTRIES) {
                val oldest = memory.entries.iterator().next().key
                memory.remove(oldest)
                savedDigests.remove(oldest)
                etags.remove(oldest)
            }
            true
        }
    }

    fun retire(retired: String) {
        synchronized(memoryLock) {
            if (generation != retired) return
            generation = null
            requests.clear()
            memory.entries.removeAll { it.value.generation == retired }
        }
    }

    fun clear(context: Context) {
        synchronized(memoryLock) {
            epoch++
            generation = null
            requests.clear()
            memory.clear()
            savedDigests.clear()
            etags.clear()
            inFlight.clear()
        }
        diskExecutor.execute {
            synchronized(diskLock) { root(context).listFiles()?.forEach { it.delete() } }
        }
    }

    private fun file(context: Context, route: PageRoute, path: String): File {
        val key = JSONArray(listOf(route.origin, route.user, route.organization, route.team, path)).toString()
        val hash = MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).joinToString("") { "%02x".format(it) }
        return File(root(context), if (path.contains("/t3-sessions")) "$hash.$KEPT" else hash)
    }

    /** A computer's T3 sessions stay readable while it is off, however long that is, as in T3 Code itself.
     * Every other read is dropped after a day; the size and count limits cover both. */
    private fun expired(file: File) = file.extension != KEPT &&
        System.currentTimeMillis() - file.lastModified() !in 0L until DAY

    private fun load(target: File): JSONObject? = synchronized(diskLock) {
        runCatching {
            if (target.length() !in 1L..LIMIT.toLong() || expired(target)) return@runCatching null
            JSONObject(AtomicFile(target).readFully().decodeToString())
        }.getOrNull()
    }

    private fun scheduleSave(target: File, key: String, data: JSONObject, expectedEpoch: Long) {
        val snapshot = runCatching { JSONObject(data.toString()) }.getOrNull() ?: return
        diskExecutor.execute {
            if (synchronized(memoryLock) { epoch != expectedEpoch }) return@execute
            runCatching {
                val bytes = (display(snapshot) as JSONObject).toString().toByteArray()
                if (bytes.size > LIMIT) return@runCatching
                val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
                    .joinToString("") { "%02x".format(it) }
                val unchanged = synchronized(memoryLock) {
                    if (epoch != expectedEpoch) return@runCatching
                    savedDigests[key] == digest
                }
                if (unchanged) return@runCatching
                synchronized(diskLock) {
                    if (synchronized(memoryLock) { epoch != expectedEpoch }) return@runCatching
                    val previousDigestKnown = synchronized(memoryLock) { savedDigests.containsKey(key) }
                    if (!previousDigestKnown && target.exists() && bytes.contentEquals(target.readBytes())) {
                        synchronized(memoryLock) { if (epoch == expectedEpoch) savedDigests[key] = digest }
                        return@runCatching
                    }
                    val dir = requireNotNull(target.parentFile)
                    dir.mkdirs()
                    val file = AtomicFile(target)
                    val output = file.startWrite()
                    try {
                        output.write(bytes)
                        file.finishWrite(output)
                    } catch (error: Exception) {
                        file.failWrite(output)
                        throw error
                    }
                    synchronized(memoryLock) { if (epoch == expectedEpoch) savedDigests[key] = digest }
                    writesSincePrune++
                    if (writesSincePrune >= PRUNE_INTERVAL || writesSincePrune == 1) {
                        writesSincePrune = 0
                        var total = 0L
                        dir.listFiles()?.sortedByDescending { it.lastModified() }?.forEachIndexed { index, entry ->
                            total += entry.length()
                            if (total > LIMIT || index >= 128 || expired(entry)) entry.delete()
                        }
                    }
                }
            }
        }
    }

    fun prefetch(context: Context, session: PageSession, scope: CoroutineScope, path: String) {
        if (!session.active() || freshSync(session, path) != null) return
        scope.launch(Dispatchers.IO) {
            runCatching { fetch(context, session, path, forceNetwork = false) { session.get(path) } }
        }
    }

    suspend fun read(context: Context, session: PageSession, path: String): JSONObject? {
        if (!session.active() || !session.allowsDeltaCache) return null
        val key = memoryKey(session, path)
        synchronized(memoryLock) { memory[key]?.value }?.let { return it }
        val startEpoch = synchronized(memoryLock) { epoch }
        val loaded = withContext(Dispatchers.IO) { load(file(context, session.route, path)) } ?: return null
        putMemory(key, loaded, 0L, "", startEpoch)
        return loaded
    }

    suspend fun fetch(
        context: Context,
        session: PageSession,
        path: String,
        forceNetwork: Boolean = true,
        coalesce: Boolean = true,
        request: suspend () -> JSONObject,
    ): JSONObject = withContext(Dispatchers.IO) {
        if (!session.allowsDeltaCache) return@withContext request()
        if (!forceNetwork) {
            freshSync(session, path)?.let { return@withContext it }
        }
        val key = memoryKey(session, path)
        var ownDeferred: CompletableDeferred<JSONObject>? = null
        if (coalesce) {
            val existing = synchronized(memoryLock) {
                inFlight[key] ?: CompletableDeferred<JSONObject>().also {
                    inFlight[key] = it
                    ownDeferred = it
                }
            }
            if (ownDeferred == null) return@withContext existing.await()
        }
        val target = file(context, session.route, path)
        val ticket = Any()
        val startEpoch = synchronized(memoryLock) {
            if (!session.active()) throw CancellationException()
            generation = session.route.generation
            requests[target.name] = ticket
            epoch
        }
        try {
            val fresh = withContext(PageReadMode(forceNetwork = forceNetwork)) { request() }
            if (!session.active()) throw CancellationException()
            val prior = synchronized(memoryLock) { memory[key]?.value } ?: load(target)
            val combined = devRefresh(path, prior, fresh)
            val now = System.currentTimeMillis()
            val shouldSave = synchronized(memoryLock) {
                if (!session.active()) throw CancellationException()
                val stored = putMemory(key, combined, now, session.route.generation, startEpoch)
                stored && requests[target.name] === ticket
            }
            if (shouldSave) scheduleSave(target, key, combined, startEpoch)
            ownDeferred?.complete(combined)
            combined
        } catch (failure: PageFailure) {
            var deleteFiles: Pair<File, File?>? = null
            var clearAll = false
            synchronized(memoryLock) {
                if ((failure.accessLost || failure.code == "HTTP_410") && session.active()) {
                    epoch++
                    if (failure.code == "HTTP_401") {
                        clearAll = true
                    } else {
                        memory.remove(key)
                        savedDigests.remove(key)
                        etags.remove(key)
                        val transcriptFile = if (path.contains("/view?conversation=")) {
                            val tPath = path.substringBefore("/view?") + "/transcript"
                            val tKey = memoryKey(session, tPath)
                            memory.remove(tKey)
                            savedDigests.remove(tKey)
                            etags.remove(tKey)
                            file(context, session.route, tPath).also { requests.remove(it.name) }
                        } else null
                        deleteFiles = target to transcriptFile
                    }
                    requests.remove(target.name)
                }
            }
            if (clearAll) clear(context)
            deleteFiles?.let { (main, sibling) ->
                diskExecutor.execute {
                    synchronized(diskLock) {
                        AtomicFile(main).delete()
                        sibling?.let { AtomicFile(it).delete() }
                    }
                }
            }
            ownDeferred?.completeExceptionally(failure)
            throw failure
        } catch (error: Throwable) {
            ownDeferred?.completeExceptionally(error)
            throw error
        } finally {
            synchronized(memoryLock) {
                if (requests[target.name] === ticket) requests.remove(target.name)
                if (ownDeferred != null && inFlight[key] === ownDeferred) inFlight.remove(key)
            }
        }
    }

    suspend fun expand(
        context: Context, session: PageSession, path: String, environment: String, row: JSONObject, cursor: String,
    ): JSONObject {
        val id = row.text("sourceItemId")
        val address = if (cursor.isEmpty()) cardQuery("$path/items", "itemId" to id) else
            cardQuery("$path/history", "view" to "work", "throughEntryId" to id, "cursor" to cursor)
        val result = session.get(address)
        if (cursor.isEmpty() && result.obj("item").id != id) throw PageFailure("ITEM_MISMATCH")
        withContext(Dispatchers.IO) {
            val key = memoryKey(session, path)
            val target = file(context, session.route, path)
            val stored = synchronized(memoryLock) { memory[key]?.value } ?: load(target) ?: return@withContext
            if (session.active() && stored.text("environmentId") == environment) {
                val updated = JSONObject(stored.toString())
                    .put("expandedItems", devExpand(stored.obj("expandedItems"), row, cursor, result))
                val currentEpoch = synchronized(memoryLock) { epoch }
                if (putMemory(key, updated, System.currentTimeMillis(), session.route.generation, currentEpoch)) {
                    scheduleSave(target, key, updated, currentEpoch)
                }
            }
        }
        return result
    }

    suspend fun earlierLog(context: Context, session: PageSession, path: String, cursor: String): JSONObject {
        val page = session.get(cardQuery(path, "before" to cursor))
        withContext(Dispatchers.IO) {
            val key = memoryKey(session, path)
            val target = file(context, session.route, path)
            val current = synchronized(memoryLock) { memory[key]?.value } ?: load(target) ?: return@withContext
            if (session.active() && current.text("olderCursor") == cursor &&
                current.obj("session").id == page.obj("session").id) {
                val updated = JSONObject(current.toString())
                    .put("entries", devJoin(page.rows("entries"), current.rows("entries")))
                    .put("olderCursor", page.opt("olderCursor"))
                val currentEpoch = synchronized(memoryLock) { epoch }
                if (putMemory(key, updated, System.currentTimeMillis(), session.route.generation, currentEpoch)) {
                    scheduleSave(target, key, updated, currentEpoch)
                }
            }
        }
        return page
    }

    suspend fun earlier(context: Context, session: PageSession, path: String, cursor: String, env: String): JSONObject? {
        val page = session.get(cardQuery("$path/history", "cursor" to cursor))
        return withContext(Dispatchers.IO) {
            val key = memoryKey(session, path)
            val target = file(context, session.route, path)
            val current = synchronized(memoryLock) { memory[key]?.value } ?: load(target) ?: return@withContext null
            if (!session.active() || current.text("historyCursor") != cursor ||
                current.text("environmentId") != env) return@withContext null
            val updated = JSONObject(current.toString())
            for (name in listOf("items", "messages")) {
                updated.put(name, devJoin(page.rows(name), current.rows(name)))
            }
            updated.put("historyCursor", page.opt("nextCursor")).put("hasMoreHistory", page.optBoolean("hasMoreHistory"))
            val currentEpoch = synchronized(memoryLock) { epoch }
            if (putMemory(key, updated, System.currentTimeMillis(), session.route.generation, currentEpoch)) {
                scheduleSave(target, key, updated, currentEpoch)
            }
            updated
        }
    }
}

internal fun devItemKey(row: JSONObject) = row.id.ifEmpty { row.text("sourceThreadId") + ":" + row.text("sourceItemId") }
private fun devJoin(first: List<JSONObject>, last: List<JSONObject>) =
    JSONArray((first + last).asReversed().distinctBy(::devItemKey).asReversed())

/** A late answer must not replace a newer list. A restarted feed counts from one again, so the computer's
 * own clock decides; a list that carries no time is taken as it comes. */
private fun devOlder(list: JSONObject, saved: JSONObject): Boolean {
    fun time(value: JSONObject) = runCatching { Instant.parse(value.obj("snapshot").text("observedAt")) }.getOrNull()
    if (list.obj("snapshot").text("environmentId") != saved.obj("snapshot").text("environmentId")) return false
    val next = time(list) ?: return false
    val last = time(saved) ?: return false
    val incoming = list.text("snapshotSequence").toBigIntegerOrNull() ?: return false
    val kept = saved.text("snapshotSequence").toBigIntegerOrNull() ?: return false
    return next < last && incoming < kept
}

/** Nobody can say a computer that is not answering is still working. */
private fun devAtRest(row: JSONObject) {
    row.put("running", false).put("workingStartedAt", JSONObject.NULL)
    if (row.optBoolean("working")) row.put("working", false)
    if (row.text("section") == "working") row.put("section", "active")
    if (row.text("status") in setOf("working", "preparing", "waiting")) row.put("status", "ready")
}

internal fun devRefresh(path: String, previous: JSONObject?, next: JSONObject): JSONObject {
    if (previous == null) return next
    if (path.endsWith("/log")) {
        val older = previous.rows("entries")
        val entries = next.rows("entries")
        val first = entries.firstOrNull() ?: return next
        val overlap = older.indexOfFirst { it.id == first.id }
        if (overlap < 0 || next.text("olderCursor").isBlank() ||
            previous.obj("session").id != next.obj("session").id) return next
        return next.put("olderCursor", previous.opt("olderCursor")).put("entries", devJoin(older.take(overlap), entries))
    }
    if (path.endsWith("/transcript")) {
        val prior = if (previous.optLong("cursor") <= next.optLong("cursor"))
            previous.rows("events").filter { it.optLong("seq") > next.optLong("oldest") } else emptyList()
        val seen = prior.lastOrNull()?.optLong("seq") ?: next.optLong("oldest")
        return next.put("events", JSONArray(prior + next.rows("events").filter { it.optLong("seq") > seen }))
    }
    if (path.contains("/machines/t3-sessions")) {
        for (list in next.rows("data")) {
            // The last known sessions stay until the computer reports again, as in T3 Code.
            if (!list.optBoolean("enabled") || list.optBoolean("serviceOnly")) continue
            val old = previous.rows("data").find { it.text("executorId") == list.text("executorId") } ?: continue
            if (!old.optBoolean("enabled") || old.optBoolean("serviceOnly") || old.isNull("snapshot")) continue
            if (!list.isNull("snapshot") && !devOlder(list, old)) continue
            val online = list.optBoolean("available")
            val saved = display(old.obj("snapshot")) as JSONObject
            if (!online) saved.rows("rows").forEach(::devAtRest)
            list.put("snapshot", saved).put("refreshing", online)
                .put("snapshotSequence", old.opt("snapshotSequence")).put("snapshotRevision", old.opt("snapshotRevision"))
        }
        return next
    }
    if (!path.contains("/t3-sessions/") || previous.text("environmentId").isEmpty() ||
        next.text("environmentId") != previous.text("environmentId") || next.text("threadId") != previous.text("threadId")) return next
    if (next.text("bridgeError").isNotEmpty() && !next.optBoolean("bridgeReady") && next.rows("messages").isEmpty()) {
        return previous.put("bridgeError", next.text("bridgeError"))
            .put("bridgeErrorCode", next.text("bridgeErrorCode"))
    }
    if (!next.isNull("snapshotSequence") && next.optLong("snapshotSequence") < previous.optLong("snapshotSequence")) return previous
    next.put("expandedItems", previous.opt("expandedItems"))
    if (!next.optBoolean("hasMoreHistory")) return next
    val fields = listOf("items", "messages")
    val primary = fields.firstOrNull { next.rows(it).isNotEmpty() } ?: return next
    for (field in fields) {
        val fresh = next.rows(field)
        val first = fresh.firstOrNull()?.let(::devItemKey) ?: continue
        val old = previous.rows(field)
        val overlap = old.indexOfFirst { devItemKey(it) == first }
        if (overlap < 0 && field == primary) return next
        if (overlap > 0) next.put(field, devJoin(old.take(overlap), fresh))
    }
    return next.put("historyCursor", previous.opt("historyCursor"))
        .put("hasMoreHistory", previous.optBoolean("hasMoreHistory"))
}

@Composable
internal fun devSnapshotRead(
    session: PageSession, path: String, version: Int, cacheOnly: Boolean = false, request: suspend () -> JSONObject,
): Read<JSONObject> {
    val context = LocalContext.current
    var read: Read<JSONObject> by remember(session.route.owner, path) {
        val sync = DevSnapshots.cachedSync(session, path)
        mutableStateOf<Read<JSONObject>>(if (sync != null) Read(value = sync, loading = !cacheOnly) else Read())
    }
    LaunchedEffect(session.route.owner, path, version, cacheOnly, LocalGrantRevision.current) {
        if (read.value == null) {
            val cached = DevSnapshots.read(context, session, path)
            if (cached != null && session.active()) read = Read(value = cached)
        }
        if (cacheOnly) {
            read = read.copy(loading = false)
            return@LaunchedEffect
        }
        read = read.copy(loading = true, failed = false)
        val next: Read<JSONObject> = try {
            Read(value = DevSnapshots.fetch(context, session, path, forceNetwork = version > 0, request = request),
                loading = false)
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (error: Exception) {
            if (error is PageFailure && error.code == "HTTP_410") Read(loading = false, failed = true, accessLost = true)
            else read.copy(value = display(read.value) as? JSONObject).failedRead(error, true) {
                read = it
                delay(RENEWAL_TIMEOUT_MS)
            }
        }
        read = next
    }
    return read
}
