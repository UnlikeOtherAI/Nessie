package expo.modules.nessiedictation

import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineTransducerModelConfig
import java.io.File

/**
 * sherpa-onnx's own Kotlin API, loaded lazily on first dictation so neither
 * libonnxruntime.so nor libsherpa-onnx-jni.so is mapped during normal app use.
 */
private class SherpaRecognizer(directory: File) : Recognizer {
    private val recognizer: OfflineRecognizer

    init {
        // Load onnxruntime first so libsherpa-onnx-jni.so can resolve OrtGetApiBase.
        try { System.loadLibrary("onnxruntime") } catch (_: UnsatisfiedLinkError) { }
        recognizer = OfflineRecognizer(config = OfflineRecognizerConfig(
            featConfig = FeatureConfig(sampleRate = 16000, featureDim = 80),
            modelConfig = OfflineModelConfig(
                transducer = OfflineTransducerModelConfig(
                    encoder = File(directory, "encoder.int8.onnx").absolutePath,
                    decoder = File(directory, "decoder.int8.onnx").absolutePath,
                    joiner = File(directory, "joiner.int8.onnx").absolutePath,
                ),
                tokens = File(directory, "tokens.txt").absolutePath,
                modelType = "nemo_transducer", numThreads = 2, provider = "cpu", debug = false,
            ),
        ))
    }

    override fun transcribe(samples: FloatArray): String {
        val stream = recognizer.createStream()
        try {
            stream.acceptWaveform(samples, 16000)
            recognizer.decode(stream)
            return recognizer.getResult(stream).text
        } finally { stream.release() }
    }

    override fun release() = recognizer.release()
}

/** The process-wide engine used by both the app module and the keyboard. */
object DictationEngine {
    private fun verifyDirectory(filesDir: File): File {
        val directory = DictationModel.directory(filesDir)
        val files = DictationModel.files(File(directory, "manifest.json").readText())
        check(DictationModel.verify(directory, files)) { "model_integrity" }
        return directory
    }

    private val shared = SharedEngine(
        prepare = { filesDir -> SherpaRecognizer(verifyDirectory(filesDir)) },
        ready = { filesDir, ready -> DictationCore.request(DictationCore.database(filesDir), "ready", ready.toString(), "") },
    )

    val loaded: Boolean get() = shared.loaded

    /** Verifies every pinned model file without loading ONNX or mapping native libraries. */
    fun verify(filesDir: File) { verifyDirectory(filesDir) }

    /** Blocking: verifies every pinned file before the first load. Never call on the main thread. */
    fun load(filesDir: File) = shared.load(filesDir)

    fun transcribe(filesDir: File, pcm: ShortArray, count: Int = pcm.size): String = shared.transcribe(filesDir, pcm, count)

    fun release() = shared.release()

    fun evict() = shared.evict()
}
