package works.nessie.chat

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.UUID

/** One widget of a person's own in one team, as this phone keeps it: how it looks and what it reads. */
internal class HomeWidgetRecord(
    val id: String, val user: String, val team: String, val teamName: String, val updatedAt: Long,
    val design: HomeWidgetDesign,
    /** The painted background's file. A new picture gets a new name, so nobody shows half of a change. */
    val picture: String?,
) {
    fun document(): String = JSONObject().put("format", 1).put("id", id).put("userId", user).put("teamId", team)
        .put("teamName", teamName).put("updatedAt", updatedAt).put("picture", picture)
        .put("design", JSONObject(design.document)).toString()

    companion object {
        /** Null for what this version of the app cannot draw. */
        fun read(document: String): HomeWidgetRecord? {
            val json = HomeWidgetJson.read(document) ?: return null
            return HomeWidgetRecord(
                json["id"].text ?: return null, json["userId"].text ?: return null, json["teamId"].text ?: return null,
                json["teamName"].text.orEmpty(), json["updatedAt"].number?.toLong() ?: return null,
                json["design"].document?.let { HomeWidgetDesign.read(it) } ?: return null, json["picture"].text)
        }
    }
}

/**
 * The widgets of everybody signed in on this phone, what each last showed, and the keys they read new values with.
 * They are on the person's shelf of [PersonStore] and leave the phone with them. The phone's backup has none of it.
 */
internal class HomeWidgetStore(context: Context) {
    private val context = context.applicationContext
    private val files = PersonStore.files(this.context)

    private fun file(user: String, name: String) = files.item(name, PersonShelf.HomeWidgets, user)

    /** The one changed last comes first. */
    fun all(): List<HomeWidgetRecord> = files.everybody(PersonShelf.HomeWidgets)
        .filter { it.name.endsWith(DESIGN) }.mapNotNull { file -> read(file)?.let { HomeWidgetRecord.read(it) } }
        .sortedByDescending { it.updatedAt }

    fun record(id: String): HomeWidgetRecord? = files.everybody(PersonShelf.HomeWidgets)
        .firstOrNull { it.name == id + DESIGN }?.let(::read)?.let { HomeWidgetRecord.read(it) }

    fun picture(record: HomeWidgetRecord): File? =
        record.picture?.let { file(record.user, it + PICTURE) }?.takeIf(File::isFile)

    /** [painted] is a new background, already named in the record. */
    fun save(record: HomeWidgetRecord, painted: ByteArray?) {
        val name = record.picture
        if (painted != null && name != null) write(record.user, name + PICTURE, painted)
        write(record.user, record.id + DESIGN, record.document().toByteArray())
        removeUnusedPictures(record.user)
    }

    fun remove(record: HomeWidgetRecord) {
        val design = file(record.user, record.id + DESIGN)
        if (design.exists() && !design.delete()) throw IOException("The widget could not be removed")
        forgetContent(record)
        removeUnusedPictures(record.user)
    }

    private fun removeUnusedPictures(user: String) {
        val used = all().mapNotNull { record -> record.picture?.let { it + PICTURE } }.toSet()
        file(user, "").listFiles().orEmpty().filter { it.name.endsWith(PICTURE) && it.name !in used }
            .forEach(File::delete)
    }

    // What a widget last showed

    fun content(record: HomeWidgetRecord): HomeWidgetContent? =
        read(file(record.user, record.id + CONTENT))?.let { HomeWidgetJson.read(it) }
            ?.let { HomeWidgetContent.read(it) }

    fun saveContent(record: HomeWidgetRecord, answer: String) =
        write(record.user, record.id + CONTENT, answer.toByteArray())

    fun forgetContent(record: HomeWidgetRecord) {
        file(record.user, record.id + CONTENT).delete()
    }

    private fun read(file: File): String? = try {
        file.takeIf(File::isFile)?.readText()
    } catch (_: IOException) {
        null
    }

    private fun write(user: String, name: String, bytes: ByteArray) {
        val place = file(user, name)
        files.open(place, user)
        val part = File(place.parentFile, "$name.part")
        part.writeBytes(bytes)
        if (!part.renameTo(place)) throw IOException("The widget could not be written")
    }

    // The key a widget reads with

    /** It opens the values of this person's widgets in one team, and nothing else (`HomeWidgetFeed` on the server). */
    class Feed(val key: String, val origin: String)

    private fun sealed(user: String) =
        SealedValues(context, PersonPreferences.HomeWidgets.file, "works.nessie.home-widgets", user, ::IOException)

    fun feed(user: String, team: String): Feed? = sealed(user).read(team)?.let { HomeWidgetJson.read(it) }?.let {
        Feed(it["key"].text ?: return null, it["origin"].text ?: return null)
    }

    /** Without opening it. */
    fun hasFeed(user: String, team: String) = sealed(user).plain(team) != null

    fun saveFeed(feed: Feed, user: String, team: String) {
        if (!files.isHere(user)) throw PersonLeft()
        sealed(user).write(JSONObject().put("key", feed.key).put("origin", feed.origin).toString(), team)
    }

    fun forgetFeed(user: String, team: String) = sealed(user).remove(team)

    /** This installation of the app to the server, a different one for each person on the phone. */
    fun installation(user: String): String = sealed(user).run {
        plain(INSTALLATION) ?: UUID.randomUUID().toString().also { writePlain(it, INSTALLATION) }
    }

    private companion object {
        const val DESIGN = ".design.json"
        const val CONTENT = ".content.json"
        const val PICTURE = ".jpg"
        const val INSTALLATION = "installation"
    }
}
