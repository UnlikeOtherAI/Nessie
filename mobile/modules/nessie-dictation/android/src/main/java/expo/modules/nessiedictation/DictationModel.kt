package expo.modules.nessiedictation

import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

internal data class ModelFile(val name: String, val bytes: Long, val sha256: String)

/**
 * The model the app downloaded through `mobile/src/lib/local-dictation.ts`:
 * `<filesDir>/dictation/local-english-v1`, with its `manifest.json` and the
 * `installed` marker written after the app first constructed the engine.
 */
internal object DictationModel {
    const val ID = "local-english-v1"
    private val names = setOf(
        "decoder.int8.onnx", "encoder.int8.onnx", "joiner.int8.onnx", "tokens.txt", "LICENSE.pdf", "Notice.txt",
    )
    private val hex = Regex("^[a-f0-9]{64}$")

    fun directory(filesDir: File) = File(filesDir, "dictation/$ID")

    fun installed(directory: File) = File(directory, "installed").isFile && File(directory, "manifest.json").isFile

    /** Only the pinned file set the app accepts; anything else is not this model. */
    fun files(manifest: String): List<ModelFile> {
        val value = JSONObject(manifest)
        check(value.getString("id") == ID && value.getString("runtime") == "sherpa-onnx")
        val entries = value.getJSONArray("files")
        val files = (0 until entries.length()).map {
            val file = entries.getJSONObject(it)
            ModelFile(file.getString("name"), file.getLong("bytes"), file.getString("sha256"))
        }
        return accepted(files)
    }

    fun accepted(files: List<ModelFile>): List<ModelFile> {
        check(files.size == names.size && files.map { it.name }.toSet() == names)
        check(files.all { it.bytes > 0 && hex.matches(it.sha256) })
        return files
    }

    /** Size and SHA-256 of every pinned file, read in bounded chunks. */
    fun verify(directory: File, files: List<ModelFile>): Boolean = files.all { expected ->
        val file = File(directory, expected.name)
        if (!file.isFile || file.length() != expected.bytes) return@all false
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(256 * 1024)
        file.inputStream().use { input ->
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
        }
        digest.digest().joinToString("") { "%02x".format(it) } == expected.sha256
    }
}
