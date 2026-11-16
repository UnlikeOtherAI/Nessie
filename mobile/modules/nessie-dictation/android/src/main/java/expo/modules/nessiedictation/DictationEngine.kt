package expo.modules.nessiedictation

import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineTransducerModelConfig
import java.io.File

/**
 * sherpa-onnx's own Kotlin API, from the classes and native library that
 * react-native-sherpa-onnx already packages; the APK carries one copy.
 */
private class SherpaRecognizer(directory: File) : Recognizer {
    private val recognizer = OfflineRecognizer(config = OfflineRecognizerConfig(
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
    private val shared = SharedEngine(
        prepare = { filesDir ->
            val directory = DictationModel.directory(filesDir)
            val files = DictationModel.files(File(directory, "manifest.json").readText())
            check(DictationModel.verify(directory, files)) { "model_integrity" }
            SherpaRecognizer(directory)
        },
        ready = { filesDir, ready -> DictationCore.request(DictationCore.database(filesDir), "ready", ready.toString(), "") },
    )

    val loaded: Boolean get() = shared.loaded

    /** Blocking: verifies every pinned file before the first load. Never call on the main thread. */
    fun load(filesDir: File) = shared.load(filesDir)

    fun transcribe(filesDir: File, pcm: ShortArray, count: Int = pcm.size): String = shared.transcribe(filesDir, pcm, count)

    fun release() = shared.release()
}
