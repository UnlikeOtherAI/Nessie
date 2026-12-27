package works.nessie.chat

import android.content.Context
import android.net.Uri
import android.util.Log
import java.io.File
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

internal enum class DocsDesignKind(val id: String, val title: String) {
    Website("website", "design.website.title"),
    Wireframe("wireframe", "wireframe.new"),
}

/** Where a new design goes, and the names that are taken there. */
internal class DocsDesignPlace(val spaceId: String, val parentId: String?, val taken: Set<String>) {
    companion object {
        /** The person's own documents, made on first use, with the names already taken at the top of them. */
        suspend fun own(session: PageSession): DocsDesignPlace {
            val space = session.post("/api/v1/knowledge/my-docs", JSONObject()).text("spaceId")
            check(space.isNotEmpty())
            val top = DocsApi.pages(session, space).filter { it.parentId.isEmpty() }
            return DocsDesignPlace(space, null, top.mapTo(mutableSetOf()) { it.title })
        }
    }
}

internal class DocsDesignWish(
    val kind: DocsDesignKind,
    /** What it is for, in the person's words: the first thing the designer is asked. Empty: nothing is asked yet. */
    val brief: String,
    /** Empty: it is named after the brief. */
    val name: String,
    /** The person's own pictures for the page, kept beside it. */
    val photos: List<Uri>,
)

/** The page is there whatever became of the rest: one that was not [asked] for can be in its own chat. */
internal class DocsStartedDesign(val pageId: String, val asked: Boolean)

/** The most photos one request can name. */
internal const val DESIGN_PHOTOS = 8

/**
 * The page is made and the designer asked before it opens, so the work is under way when the person arrives. The same
 * steps live in ios/Docs/DocsDesignStart.swift, and in `design-hooks.ts` on the web.
 */
internal object DocsDesignStart {
    private class Blank(val title: String, val body: String)

    suspend fun start(
        session: PageSession, context: Context, wish: DocsDesignWish, place: DocsDesignPlace,
    ): DocsStartedDesign {
        val request = JSONObject().put("screen", "").put("action", "startDesign").put("kind", wish.kind.id)
            .put("brief", wish.brief).put("name", wish.name).put("title", session.docs("design.${wish.kind.id}.name"))
            .put("home", session.docs("wireframe.home")).put("language", session.copy.locale.toLanguageTag())
        val blank = DrawingReader.ask(request) { Blank(it.text("title"), it.text("body")) } ?: throw DrawingFailure()
        val page = if (wish.kind == DocsDesignKind.Website) {
            upload(session, context, place, "${blank.title}.html", "text/html", blank.body.toByteArray())
        } else {
            DocsApi.createPage(session, place.spaceId, place.parentId, "package", blank.title, blank.body)
        }
        val pictures = save(session, context, wish.photos, place)
        if (wish.brief.isEmpty()) return DocsStartedDesign(page.id, true)
        return try {
            DocsDesignChats.ask(session, page, wish.brief, pictures, missedPhotos = pictures.size < wish.photos.size)
            DocsStartedDesign(page.id, true)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            Log.w("Docs", "the designer was not asked", error)
            DocsStartedDesign(page.id, false)
        }
    }

    /** Saves the photos under names the folder does not have yet. What comes back are the names of those saved. */
    private suspend fun save(
        session: PageSession, context: Context, photos: List<Uri>, place: DocsDesignPlace,
    ): List<String> {
        val taken = place.taken.toMutableSet()
        return photos.mapNotNull { photo ->
            val name = generateSequence(1) { it + 1 }.map { "photo-$it.jpg" }.first { it !in taken }
            taken += name
            try {
                val jpeg = withContext(Dispatchers.Default) { docsPictureJpeg(context.contentResolver, photo) }
                upload(session, context, place, name, "image/jpeg", jpeg)
                name
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Log.w("Docs", "a photo was not saved", error)
                null
            }
        }
    }

    private suspend fun upload(
        session: PageSession, context: Context, place: DocsDesignPlace, name: String, mime: String, bytes: ByteArray,
    ): DocsPage {
        val written = File(context.cacheDir, "docs-design-${UUID.randomUUID()}")
        try {
            withContext(Dispatchers.IO) { written.writeBytes(bytes) }
            val file = DocsPickedFile(Uri.fromFile(written), name, mime)
            return DocsApi.uploadFile(session, place.spaceId, place.parentId, file)
        } finally {
            written.delete()
        }
    }
}
