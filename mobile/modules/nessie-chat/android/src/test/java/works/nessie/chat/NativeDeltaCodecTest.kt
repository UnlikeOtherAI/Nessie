package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class NativeDeltaCodecTest {
    private fun loadFixture(): JSONObject {
        val candidates = listOf(
            File("../../test/fixtures/native-delta-vectors.json"),
            File("../../../test/fixtures/native-delta-vectors.json"),
            File("mobile/test/fixtures/native-delta-vectors.json"),
        )
        var dir: File? = File(System.getProperty("user.dir") ?: ".")
        while (dir != null) {
            val probe = File(dir, "mobile/test/fixtures/native-delta-vectors.json")
            if (probe.isFile) return JSONObject(probe.readText())
            dir = dir.parentFile
        }
        val found = candidates.firstOrNull { it.isFile }
            ?: error("Could not locate mobile/test/fixtures/native-delta-vectors.json from ${System.getProperty("user.dir")}")
        return JSONObject(found.readText())
    }

    @Test fun matchesSharedGoldenCanonicalJsonAndSha256ByteForByte() {
        val fixture = loadFixture()
        val canonical = fixture.getJSONArray("canonical")
        assertTrue(canonical.length() >= 5)
        for (i in 0 until canonical.length()) {
            val vec = canonical.getJSONObject(i)
            val name = vec.getString("name")
            val value = vec.get("value")
            assertEquals("canonical mismatch for $name", vec.getString("canonical"), NativeDeltaCodec.canonicalJson(value))
            assertEquals("sha256 mismatch for $name", vec.getString("sha256"), NativeDeltaCodec.canonicalHash(value))
        }
    }

    @Test fun matchesSharedGoldenDeltaVectorsByteForByte() {
        val fixture = loadFixture()
        val deltas = fixture.getJSONArray("deltas")
        assertTrue(deltas.length() >= 8)
        for (i in 0 until deltas.length()) {
            val vec = deltas.getJSONObject(i)
            val name = vec.getString("name")
            val base = vec.get("base")
            val patch = vec.get("patch")
            val expectedHash = vec.getString("targetHash")
            assertEquals("baseHash mismatch for $name", vec.getString("baseHash"), NativeDeltaCodec.canonicalHash(base))
            val applied = NativeDeltaCodec.applyDelta(base, patch)
            assertNotNull("applyDelta returned null for $name", applied)
            assertEquals("targetHash mismatch for $name", expectedHash, NativeDeltaCodec.canonicalHash(applied))
        }
    }

    @Test fun parsesWeakAndProxyMutatedEtagsCleanly() {
        val hash = NativeDeltaCodec.canonicalHash(JSONObject().put("ok", true))
        assertEquals(hash, NativeDeltaCodec.parseEtagHash("W/\"nd1-$hash\""))
        assertEquals(hash, NativeDeltaCodec.parseEtagHash("\"nd1-$hash\""))
        assertEquals(hash, NativeDeltaCodec.parseEtagHash("W/\"nd1-$hash-gzip\""))
        assertEquals(hash, NativeDeltaCodec.parseEtagHash("\"nd1-$hash-br\""))
        assertEquals(hash, NativeDeltaCodec.parseEtagHash("w/\"nd1-$hash-zstd\""))
        assertNull(NativeDeltaCodec.parseEtagHash("\"7\""))
        assertNull(NativeDeltaCodec.parseEtagHash("W/\"nd1-short\""))
        assertNull(NativeDeltaCodec.parseEtagHash(null))
    }

    @Test fun policyAllowsNonAdminDomainsAndBlocksAdminFinanceMailAndSecrets() {
        val allowed = listOf(
            "GET" to "/api/v1/messaging/channels",
            "GET" to "/api/v1/messaging/alerts/summary",
            "GET" to "/api/v1/tasks/projects",
            "POST" to "/api/v1/tables/00000000-0000-4000-8000-000000000001/query",
            "POST" to "/api/v1/knowledge/search",
            "GET" to "/api/v1/knowledge/messages/00000000-0000-4000-8000-000000000001/attachments",
            "GET" to "/api/v1/comms/conversations",
            "GET" to "/api/v1/comms/calendar/team-week?week=2026-12-21",
            "GET" to "/api/v1/executors/dev/work",
            "GET" to "/api/v1/integrations/dashboards",
        )
        for ((method, path) in allowed) {
            assertTrue("expected cacheable: $method $path", NativeDeltaPolicy.isCacheable(path, method))
        }

        val denied = listOf(
            "GET" to "/api/v1/finance/terms/status",
            "GET" to "/api/v1/admin/overview",
            "GET" to "/api/v1/billing/summary",
            "GET" to "/api/v1/billing-platform/admin/overview",
            "GET" to "/api/v1/ops/health",
            "GET" to "/api/v1/audit-log",
            "GET" to "/api/v1/comms/mail/accounts",
            "GET" to "/api/v1/gmail/accounts",
            "GET" to "/api/v1/integrations/deeptest/runs",
            "GET" to "/api/v1/executors/00000000-0000-4000-8000-000000000001/coding-sessions",
            "GET" to "/api/v1/dev/builds",
            "GET" to "/api/v1/executors/dev/work/00000000-0000-4000-8000-000000000001",
            "GET" to "/api/v1/knowledge/pages/00000000-0000-4000-8000-000000000001/public-link",
            "GET" to "/api/v1/knowledge/pages/00000000-0000-4000-8000-000000000001/live-draft",
            "GET" to "/api/auth/refresh",
            "GET" to "/api/v1/messaging/events/stream",
            "GET" to "/api/v1/messaging/search?q=hi",
            "GET" to "/api/v1/messaging/messages/search?q=hi",
            "GET" to "/api/v1/messaging/messages/search/page",
            "GET" to "/api/v1/messaging/channels/c1/messages/search?q=hi",
            "GET" to "/api/v1/messaging/threads/t1/messages?updatedSince=2026-12-23T00:00:00Z",
            "GET" to "/api/v1/comms/conversations/c1/messages?afterSeq=5",
            "POST" to "/api/v1/tasks",
        )
        for ((method, path) in denied) {
            assertFalse("expected denied: $method $path", NativeDeltaPolicy.isCacheable(path, method))
        }
    }

    @Test
    fun applyDeltaClearsFieldToJsonNull() {
        val base = JSONObject().put("id", "m1").put("note", "old")
        val patch = JSONObject().put("\$d", "o").put("s", JSONObject().put("note", JSONObject.NULL))
        val merged = NativeDeltaCodec.applyDelta(base, patch) as? JSONObject
        assertEquals("m1", merged?.optString("id"))
        assertTrue(merged?.isNull("note") == true)
        val escapedNull = JSONObject().put("\$d", "v").put("v", JSONObject.NULL)
        assertEquals(JSONObject.NULL, NativeDeltaCodec.applyDelta("old", escapedNull))
    }
}
