package works.nessie.chat

import okhttp3.HttpUrl
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody

/**
 * Coordinates `NativeReadCache` and `nd1` HTTP delta headers/responses for `NessieChatModule.perform()`.
 */
internal data class DeltaRequestContext(
    val scope: String,
    val generation: String,
    val path: String,
    val method: String,
    val bodyText: String?,
    val allowsDelta: Boolean,
    val excludedAddress: Boolean,
    val isDeltaRetry: Boolean,
    val cachedRecord: NativeReadCache.Record?,
    val startedAtMs: Long,
    val requestEpoch: Long,
)

internal object NativeDeltaHttp {
    fun isExcludedAddress(address: String?): Boolean {
        val clean = address?.substringBefore('?')?.substringBefore('#').orEmpty()
        return clean == "/admin" || clean.startsWith("/admin/") || clean == "/finance" || clean.startsWith("/finance/")
    }

    fun prepare(
        route: PageRoute?,
        kind: String,
        path: String,
        method: String,
        options: Map<String, String>,
    ): Pair<DeltaRequestContext, String?> {
        val cacheMode = options["cacheMode"] ?: "default"
        val isDeltaRetry = options["deltaRetry"] == "1"
        val bodyText = options["body"]
        val generation = route?.generation.orEmpty()
        val scope = route?.let { listOf(it.origin, it.user, it.organization, it.team).joinToString("|") }.orEmpty()
        val excludedAddress = route == null || route.usesAdminScreen || isExcludedAddress(route.address)
        val allowsDelta = kind == "json" && !excludedAddress && NativeReadCache.isCacheable(path, method)
        if (kind == "json" && method != "GET" && !NativeReadCache.isReadOnlyPost(path, method) && generation.isNotEmpty()) {
            PageReadCache.noteMutation(generation)
            NativeReadCache.shared.noteMutation(generation)
        }
        val startedAtMs = System.currentTimeMillis()
        val requestEpoch = NativeReadCache.shared.currentEpoch()
        val cachedRecord = if (allowsDelta && !isDeltaRetry) {
            NativeReadCache.shared.record(scope, path, method, bodyText)
        } else null
        val ctx = DeltaRequestContext(
            scope, generation, path, method, bodyText, allowsDelta, excludedAddress,
            isDeltaRetry, cachedRecord, startedAtMs, requestEpoch,
        )
        if (cacheMode == "cache-only") {
            return ctx to (cachedRecord?.json ?: CACHE_MISS_SENTINEL)
        }
        if (allowsDelta && cacheMode == "default" && !isDeltaRetry && options["ifMatch"].isNullOrEmpty()) {
            NativeReadCache.shared.freshRecord(scope, generation, path, method, bodyText)?.let {
                return ctx to it.json
            }
        }
        return ctx to null
    }

    fun noteMutationOnComplete(ctx: DeltaRequestContext) {
        if (ctx.method != "GET" && !NativeReadCache.isReadOnlyPost(ctx.path, ctx.method) && ctx.generation.isNotEmpty()) {
            PageReadCache.noteMutation(ctx.generation)
            NativeReadCache.shared.noteMutation(ctx.generation)
        }
    }

    fun attachHeaders(builder: Request.Builder, ctx: DeltaRequestContext, options: Map<String, String>) {
        if (ctx.allowsDelta) {
            builder.header("X-Nessie-Native-Delta", "1")
            if (!ctx.isDeltaRetry && ctx.cachedRecord != null) {
                ctx.cachedRecord.etag?.takeIf { it.isNotEmpty() }?.let { builder.header("If-None-Match", it) }
                ctx.cachedRecord.deltaBase?.takeIf { it.isNotEmpty() }?.let { builder.header("X-Nessie-Delta-Base", it) }
            }
        } else {
            options["ifNoneMatch"]?.takeIf { it.isNotEmpty() }?.let { builder.header("If-None-Match", it) }
        }
        options["ifMatch"]?.takeIf { it.isNotEmpty() }?.let { builder.header("If-Match", it) }
    }

    fun noteFailure(ctx: DeltaRequestContext, code: Int) {
        if (code == 401 && ctx.generation.isNotEmpty()) {
            PageReadCache.retire(ctx.generation)
            NativeReadCache.shared.retire(ctx.generation)
        } else if (!ctx.excludedAddress && ctx.scope.isNotEmpty() &&
            (code in setOf(404, 410) || (code == 403 &&
                (ctx.method.equals("GET", ignoreCase = true) || NativeReadCache.isReadOnlyPost(ctx.path, ctx.method))))
        ) {
            // Evict subtree even on non-cacheable paths (e.g. /messages?updatedSince=).
            NativeReadCache.shared.evictSubtree(ctx.scope, ctx.path, ctx.method, ctx.bodyText)
        }
    }

    fun resolveJson(ctx: DeltaRequestContext, result: Response, syncAt: String?): String? {
        val rawBody = if (result.code == 304) "" else (result.body?.string().orEmpty())
        if (!ctx.allowsDelta) return rawBody
        return NativeReadCache.shared.resolveDeltaResponse(
            scope = ctx.scope, generation = ctx.generation, path = ctx.path, method = ctx.method,
            bodyJson = ctx.bodyText, status = result.code,
            etag = result.header("ETag"), deltaHash = result.header("X-Nessie-Delta-Hash"),
            deltaBase = result.header("X-Nessie-Delta-Base"),
            deltaMode = result.header("X-Nessie-Delta-Mode"),
            baseHash = result.header("X-Nessie-Delta-Base-Hash"),
            syncAt = syncAt, responseBody = rawBody, cached = ctx.cachedRecord,
            nowMs = ctx.startedAtMs, expectedEpoch = ctx.requestEpoch,
        )
    }

    fun attachFinanceHeaders(builder: Request.Builder, method: String, target: HttpUrl) {
        if (method != "GET") return
        if (target.encodedPath in setOf("/api/v1/finance/me/receipts", "/api/v1/finance/expense-review") &&
            target.queryParameter("id") != null) {
            builder.header("x-nessie-employee-receipt-history", "1")
        }
        if (target.encodedPath.startsWith("/api/v1/finance/payroll/periods/")) {
            builder.header("x-nessie-payroll-reporting-timezone", "1")
        }
        if (target.encodedPath == "/api/v1/finance/access/payroll") {
            builder.header("x-nessie-payroll-self-assignment", "1")
        }
        if (target.encodedPath.startsWith("/api/v1/finance/cash/receipts/") &&
            financeId(target.pathSegments.last())) {
            builder.header("x-nessie-finance-receipt-detail", "3")
        }
    }

    fun readSse(path: String, body: ResponseBody, publish: (String, String, String) -> Unit): String {
        if (path == "/api/v1/messaging/events/stream") publish("connected", "", "{}")
        var name = ""
        var eventId = ""
        val source = body.source()
        while (!source.exhausted()) {
            val line = source.readUtf8Line() ?: break
            when (line.substringBefore(':')) {
                "event" -> name = line.substringAfter(':').trim()
                "id" -> eventId = line.substringAfter(':').trim()
                "data" -> {
                    publish(name, eventId, line.substringAfter(':'))
                    name = ""
                    eventId = ""
                }
            }
        }
        return ""
    }

    fun readAvatar(body: ResponseBody): String {
        val limit = 5 * 1024 * 1024
        val stream = body.byteStream()
        val buffer = ByteArray(16_384)
        val output = java.io.ByteArrayOutputStream()
        while (true) {
            val read = stream.read(buffer)
            if (read < 0) break
            check(output.size() + read <= limit) { "Avatar too large" }
            output.write(buffer, 0, read)
        }
        val bytes = output.toByteArray()
        val contentType = body.contentType()?.let { "${it.type}/${it.subtype}" }?.lowercase() ?: ""
        val prefix = bytes.take(2048).toByteArray().toString(Charsets.UTF_8).trimStart()
        val sniffSvg = prefix.startsWith("<svg", ignoreCase = true) ||
            (prefix.startsWith("<?xml") && prefix.contains("<svg", ignoreCase = true))
        val mime = when {
            contentType == "image/svg+xml" || sniffSvg -> "image/svg+xml"
            contentType in setOf("image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif") ->
                if (contentType == "image/jpg") "image/jpeg" else contentType
            else -> "image/png"
        }
        return avatarDataUrl(mime, bytes)
    }

    fun isConditionalNotModified(delta: DeltaRequestContext, options: Map<String, String>, code: Int): Boolean =
        code == 304 && (!options["ifNoneMatch"].isNullOrEmpty() || (delta.allowsDelta && !delta.isDeltaRetry && delta.cachedRecord != null))

    fun trackConditionalEtag(delta: DeltaRequestContext, options: Map<String, String>, path: String, etag: String?) {
        if (options["trackEtag"] == "1" && delta.scope.isNotEmpty() && !etag.isNullOrEmpty()) {
            DevSnapshots.recordEtag(delta.scope, path, etag)
        }
    }

    const val CACHE_MISS_SENTINEL = "__NESSIE_CACHE_MISS__"
    const val NOT_MODIFIED_SENTINEL = "__NESSIE_NOT_MODIFIED__"
}
