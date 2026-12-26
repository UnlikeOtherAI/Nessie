package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.nio.file.Files

class NativeReadCacheTest {
    private fun tempRoot(): File = Files.createTempDirectory("nessie-android-read-cache").toFile()

    @Test fun persistsToDiskAcrossColdRestartAndIsolatesScopes() {
        val root = tempRoot()
        try {
            val cache = NativeReadCache().apply { configureDiskRoot(root) }
            val scopeA = "https://t1.org.nessie.works|u1|o1|t1"
            val scopeB = "https://t2.org.nessie.works|u1|o1|t2"
            val payloadA = JSONObject().put("data", JSONArray().put(JSONObject().put("id", "c1").put("topic", "v1"))).toString()
            val payloadB = JSONObject().put("data", JSONArray().put(JSONObject().put("id", "c2").put("topic", "teamB"))).toString()
            val hashA = NativeDeltaCodec.canonicalHash(NativeDeltaCodec.parseJson(payloadA))

            cache.store(
                scope = scopeA, generation = "gen-a", path = "/api/v1/messaging/channels",
                json = payloadA, etag = "W/\"nd1-$hashA\"", deltaBase = "base-a",
                contentHash = hashA, syncAt = "2026-12-23T22:00:00Z", nowMs = 1000L,
            )
            cache.store(
                scope = scopeB, generation = "gen-b", path = "/api/v1/messaging/channels",
                json = payloadB, etag = "W/\"nd1-$hashA\"", deltaBase = "base-b",
                contentHash = hashA, nowMs = 1000L,
            )
            cache.flushDiskForTesting()

            // Fresh instance simulates cold launch with empty memory LRU
            val cold = NativeReadCache().apply { configureDiskRoot(root) }
            val recA = cold.record(scopeA, "/api/v1/messaging/channels")
            assertNotNull(recA)
            assertEquals(payloadA, recA?.json)
            assertEquals("base-a", recA?.deltaBase)
            assertEquals("2026-12-23T22:00:00Z", recA?.syncAt)
            assertEquals(payloadB, cold.record(scopeB, "/api/v1/messaging/channels")?.json)

            // retire() keeps disk (routine 401 before renewal); retireScope() wipes disk; clearAllDisk() wipes everything
            cold.retire("gen-a")
            assertNotNull(cold.record(scopeA, "/api/v1/messaging/channels"))
            cold.retireScope(scopeA, "gen-a")
            cold.flushDiskForTesting()
            assertNull(cold.record(scopeA, "/api/v1/messaging/channels"))
            assertNotNull(cold.record(scopeB, "/api/v1/messaging/channels"))

            cold.clearAllDisk()
            cold.flushDiskForTesting()
            assertNull(cold.record(scopeB, "/api/v1/messaging/channels"))

            // Mutation tracking stays scoped per generation for DevSnapshots fresh-window invalidation
            assertEquals(0L, cache.lastMutationMs("gen-a"))
            cache.noteMutation("gen-a", 12_345L)
            assertEquals(12_345L, cache.lastMutationMs("gen-a"))
            assertEquals(0L, cache.lastMutationMs("gen-b"))
        } finally {
            root.deleteRecursively()
        }
    }

    @Test fun keepsOnlyTheReadsOfTheTeamsItIsTold() {
        val root = tempRoot()
        try {
            val mine = ReadScopes.of("https://api.nessie.works", "u1", "o1", "t1")
            val left = ReadScopes.of("https://api.nessie.works", "u2", "o1", "t1")
            val path = "/api/v1/messaging/channels"
            val first = NativeReadCache().apply { configureDiskRoot(root) }
            first.store(mine, "gen-a", path, json = "{\"data\":[1]}")
            first.store(left, "gen-b", path, json = "{\"data\":[2]}")
            first.flushDiskForTesting()

            // A cold start that opens another account: the last one's reads are only on disk.
            val cache = NativeReadCache().apply { configureDiskRoot(root) }
            val late = cache.currentEpoch()
            cache.keepOnly(setOf(mine))
            assertEquals("{\"data\":[1]}", cache.record(mine, path)?.json)
            assertNull(cache.record(left, path))
            assertFalse(File(root, NativeDeltaCodec.sha256Hex(left)).exists())

            // Neither a late answer nor a screen that is still closing puts anything back.
            cache.store(left, "gen-b", path, json = "{\"data\":[2]}")
            cache.store(mine, "gen-a", path, json = "{\"data\":[3]}", expectedEpoch = late)
            cache.flushDiskForTesting()
            assertNull(cache.record(left, path))
            assertFalse(File(root, NativeDeltaCodec.sha256Hex(left)).exists())
            assertEquals("{\"data\":[1]}", cache.record(mine, path)?.json)

            cache.keepOnly(emptySet())
            assertNull(cache.record(mine, path))
            assertEquals(0, root.listFiles()?.size ?: 0)
        } finally {
            root.deleteRecursively()
        }
    }

    @Test fun resolves304PatchPostTableQueryAndRecoversOnHashMismatch() {
        val root = tempRoot()
        try {
            val cache = NativeReadCache().apply { configureDiskRoot(root) }
            val scope = "https://t1.org.nessie.works|u1|o1|t1"
            val path = "/api/v1/tasks"
            val v1 = JSONObject().put("data", JSONArray().put(JSONObject().put("id", "t1").put("title", "Old")))
            val v2 = JSONObject().put("data", JSONArray().put(JSONObject().put("id", "t1").put("title", "Edited")))
            val h1 = NativeDeltaCodec.canonicalHash(v1)
            val h2 = NativeDeltaCodec.canonicalHash(v2)

            val full = cache.resolveDeltaResponse(
                scope = scope, generation = "g1", path = path, method = "GET", bodyJson = null,
                status = 200, etag = "W/\"nd1-$h1\"", deltaHash = h1, deltaBase = "b1",
                deltaMode = "full", baseHash = null, syncAt = null, responseBody = v1.toString(), cached = null,
            )
            assertEquals(v1.toString(), full)
            val cached1 = cache.record(scope, path)
            assertNotNull(cached1)

            // 304 Not Modified returns cached payload
            val nm = cache.resolveDeltaResponse(
                scope = scope, generation = "g1", path = path, method = "GET", bodyJson = null,
                status = 304, etag = "W/\"nd1-$h1\"", deltaHash = h1, deltaBase = "b1",
                deltaMode = "not-modified", baseHash = null, syncAt = null, responseBody = "", cached = cached1,
            )
            assertEquals(v1.toString(), nm)

            // Patch applies edit cleanly and verifies SHA-256
            val patch = JSONObject()
                .put("\$d", "o")
                .put("s", JSONObject().put("data", JSONObject()
                    .put("\$d", "a").put("k", "id")
                    .put("u", JSONObject().put("t1", JSONObject().put("\$d", "o").put("s", JSONObject().put("title", "Edited"))))))
            val patched = cache.resolveDeltaResponse(
                scope = scope, generation = "g1", path = path, method = "GET", bodyJson = null,
                status = 200, etag = "W/\"nd1-$h2\"", deltaHash = h2, deltaBase = "b2",
                deltaMode = "patch", baseHash = h1, syncAt = null, responseBody = patch.toString(), cached = cached1,
            )
            assertNotNull(patched)
            assertEquals(h2, NativeDeltaCodec.canonicalHash(NativeDeltaCodec.parseJson(patched!!)))

            // Corrupted patch / wrong target hash returns null AND evicts cached record so caller retries full
            val cached2 = cache.record(scope, path)
            val corrupt = cache.resolveDeltaResponse(
                scope = scope, generation = "g1", path = path, method = "GET", bodyJson = null,
                status = 200, etag = "W/\"nd1-${"f".repeat(64)}\"", deltaHash = "f".repeat(64), deltaBase = "b3",
                deltaMode = "patch", baseHash = h2, syncAt = null, responseBody = patch.toString(), cached = cached2,
            )
            assertNull(corrupt)
            assertNull(cache.record(scope, path))

            // POST /api/v1/tables/:id/query distinct bodies do not collide and handle 200 not-modified
            val tablePath = "/api/v1/tables/00000000-0000-4000-8000-000000000001/query"
            cache.resolveDeltaResponse(
                scope = scope, generation = "g1", path = tablePath, method = "POST", bodyJson = "{\"filter\":\"a\"}",
                status = 200, etag = "W/\"nd1-$h1\"", deltaHash = h1, deltaBase = "tb1",
                deltaMode = "full", baseHash = null, syncAt = null, responseBody = v1.toString(), cached = null,
            )
            assertNotNull(cache.record(scope, tablePath, "POST", "{\"filter\":\"a\"}"))
            assertNull(cache.record(scope, tablePath, "POST", "{\"filter\":\"b\"}"))

            // Negative disk-miss cache avoids repeated misses and clears as soon as the entry is stored
            val missPath = "/api/v1/messaging/channels/home"
            assertNull(cache.record(scope, missPath))
            assertNull(cache.record(scope, missPath))
            cache.store(
                scope = scope, generation = "g1", path = missPath,
                json = v1.toString(), etag = "W/\"nd1-$h1\"", deltaBase = "hb1", contentHash = h1,
            )
            assertEquals(v1.toString(), cache.record(scope, missPath)?.json)
            val postNm = cache.resolveDeltaResponse(
                scope = scope, generation = "g1", path = tablePath, method = "POST", bodyJson = "{\"filter\":\"a\"}",
                status = 200, etag = "W/\"nd1-$h1\"", deltaHash = h1, deltaBase = "tb1",
                deltaMode = "not-modified", baseHash = null, syncAt = null, responseBody = "{\"\$d\":\"nm\"}",
                cached = cache.record(scope, tablePath, "POST", "{\"filter\":\"a\"}"),
            )
            assertEquals(v1.toString(), postNm)
        } finally {
            root.deleteRecursively()
        }
    }

    @Test fun evictsSubtreeOnAccessLossAndNeverCachesExcludedEndpoints() {
        val root = tempRoot()
        try {
            val cache = NativeReadCache().apply { configureDiskRoot(root) }
            val scope = "https://t1.org.nessie.works|u1|o1|t1"
            cache.store(scope, "g1", "/api/v1/tasks/projects/p1", json = "{\"data\":{\"id\":\"p1\"}}")
            cache.store(scope, "g1", "/api/v1/tasks/projects/p1/boards", json = "{\"data\":[]}")
            cache.store(scope, "g1", "/api/v1/tasks/projects/p2", json = "{\"data\":{\"id\":\"p2\"}}")
            cache.evictSubtree(scope, "/api/v1/tasks/projects/p1")
            assertNull(cache.record(scope, "/api/v1/tasks/projects/p1"))
            assertNull(cache.record(scope, "/api/v1/tasks/projects/p1/boards"))
            assertNotNull(cache.record(scope, "/api/v1/tasks/projects/p2"))

            cache.store(scope, "g1", "/api/v1/finance/terms/status", json = "{\"data\":{}}")
            cache.store(scope, "g1", "/api/v1/admin/overview", json = "{\"data\":{}}")
            assertNull(cache.record(scope, "/api/v1/finance/terms/status"))
            assertNull(cache.record(scope, "/api/v1/admin/overview"))

            // Updated sensitive exclusions & percent-encoding defense
            assertFalse(NativeReadCache.isCacheable("/api/v1/comms/agent-email/approvals/1/draft"))
            assertFalse(NativeReadCache.isCacheable("/api/v1/%66inance/terms"))
            assertFalse(NativeReadCache.isCacheable("/api/v1/executors/dev/machines/t3-sessions"))
            assertFalse(NativeReadCache.isCacheable("/api/v1/messaging/alerts"))
            assertFalse(NativeReadCache.isCacheable("/api/v1/comms/crm/objects/1/records/2/relations/pending"))
            assertTrue(NativeReadCache.isCacheable("/api/v1/messaging/alerts/summary"))
            assertTrue(NativeReadCache.isCacheable("/api/v1/knowledge/messages/m1/attachments"))
            assertTrue(NativeReadCache.isCacheable("/api/v1/knowledge/search", "POST"))
            assertTrue(NativeDeltaHttp.isExcludedAddress("/admin/computers"))
            assertTrue(NativeDeltaHttp.isExcludedAddress("/finance/receipts"))
            assertFalse(NativeDeltaHttp.isExcludedAddress("/projects/p1"))

            // Non-cacheable ?updatedSince= 404 still evicts thread transcript subtree
            cache.store(scope, "g1", "/api/v1/messaging/threads/t-9/messages", json = "{\"data\":[]}")
            cache.evictSubtree(scope, "/api/v1/messaging/threads/t-9/messages?updatedSince=2026-01-01T00:00:00Z")
            assertNull(cache.record(scope, "/api/v1/messaging/threads/t-9/messages"))

            // syncAt isolates main feed vs reply thread and clears on retireScope
            cache.recordSyncAt(scope, "/api/v1/messaging/threads/t1/messages", "2026-12-23T10:00:00Z")
            cache.recordSyncAt(scope, "/api/v1/messaging/threads/t1/messages?rootMessageId=r1", "2026-12-23T11:00:00Z")
            assertEquals("2026-12-23T10:00:00Z", cache.syncAt(scope, "/api/v1/messaging/threads/t1/messages"))
            assertEquals("2026-12-23T11:00:00Z", cache.syncAt(scope, "/api/v1/messaging/threads/t1/messages?rootMessageId=r1"))
            cache.retireScope(scope, "g1")
            assertNull(cache.syncAt(scope, "/api/v1/messaging/threads/t1/messages"))

            // trimMemory() drops RAM entries while preserving disk persistence for subsequent reads
            val trimRoot = tempRoot()
            try {
                val trimmed = NativeReadCache().apply { configureDiskRoot(trimRoot) }
                trimmed.store(scope, "g1", "/api/v1/tasks", json = "{\"data\":[]}")
                trimmed.flushDiskForTesting()
                trimmed.trimMemory()
                assertNull(trimmed.freshRecord(scope, "g1", "/api/v1/tasks"))
                assertEquals("{\"data\":[]}", trimmed.record(scope, "/api/v1/tasks")?.json)
            } finally {
                trimRoot.deleteRecursively()
            }

            // Cache epoch rejects stale in-flight store after clearAllDisk
            val staleEpoch = cache.currentEpoch()
            cache.clearAllDisk()
            cache.store(scope, "g1", "/api/v1/agents", json = "{\"data\":[]}", expectedEpoch = staleEpoch)
            assertNull(cache.record(scope, "/api/v1/agents"))
        } finally {
            root.deleteRecursively()
        }
    }
}
