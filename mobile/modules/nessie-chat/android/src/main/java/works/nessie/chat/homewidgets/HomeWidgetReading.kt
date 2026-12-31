package works.nessie.chat

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.util.TimeZone
import java.util.concurrent.TimeUnit

/** Reads what a widget shows now, with the key of its feed. The Home Screen asks this without the app's sign-in. */
internal class HomeWidgetReading(private val store: HomeWidgetStore) {
    enum class Outcome {
        Fresh,

        /**
         * The key ended: the person signed out, left the team, or did not open Nessie for weeks. Nothing of what was
         * read stays on the device then.
         */
        Ended,

        /** No connection, or the server could not answer. What the widget last showed stands. */
        Later,
    }

    /** Blocks. A fresh answer is in the store afterwards. */
    fun read(record: HomeWidgetRecord): Outcome {
        val feed = try {
            store.feed(record.user, record.team)
        } catch (_: IOException) {
            return Outcome.Later
        }
        if (feed == null) {
            store.forgetContent(record)
            return Outcome.Ended
        }
        val url = feed.origin.toHttpUrlOrNull()?.newBuilder()
            ?.encodedPath("/api/v1/integrations/home-widgets/feed/widgets/")?.addPathSegment(record.id)
            ?.addQueryParameter("timeZone", TimeZone.getDefault().id)?.build() ?: return Outcome.Later
        return try {
            client.newCall(Request.Builder().url(url).header("Authorization", "Bearer ${feed.key}").build()).execute()
                .use { answer ->
                    val text = if (answer.code == 200) answer.body?.string() else null
                    val data = text?.let { HomeWidgetJson.read(it) }?.get("data")
                    when {
                        answer.code == 401 -> {
                            store.forgetFeed(record.user, record.team)
                            store.forgetContent(record)
                            Outcome.Ended
                        }
                        data == null || HomeWidgetContent.read(data) == null -> Outcome.Later
                        else -> {
                            store.saveContent(record, requireNotNull(data.document))
                            Outcome.Fresh
                        }
                    }
                }
        } catch (_: IOException) {
            Outcome.Later
        }
    }

    private companion object {
        val client: OkHttpClient by lazy {
            OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(25, TimeUnit.SECONDS)
                .callTimeout(40, TimeUnit.SECONDS).followRedirects(false).build()
        }
    }
}
