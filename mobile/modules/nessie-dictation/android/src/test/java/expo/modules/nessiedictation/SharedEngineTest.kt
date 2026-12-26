package expo.modules.nessiedictation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class SharedEngineTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun concurrentCallersConstructTheModelOnceAndReportReadyOnce() {
        val constructed = AtomicInteger(); val ready = mutableListOf<Boolean>()
        val engine = SharedEngine(
            prepare = {
                constructed.incrementAndGet(); Thread.sleep(50)
                object : Recognizer {
                    override fun transcribe(samples: FloatArray) = samples.size.toString()
                    override fun release() { }
                }
            },
            ready = { _, value -> synchronized(ready) { ready += value } },
        )
        val pool = Executors.newFixedThreadPool(4)
        val gate = CountDownLatch(1)
        val results = (0 until 4).map { pool.submit<String> { gate.await(); engine.transcribe(folder.root, ShortArray(8)) } }
        gate.countDown()
        assertEquals(List(4) { "8" }, results.map { it.get(5, TimeUnit.SECONDS) })
        pool.shutdown()
        assertEquals(1, constructed.get())
        assertEquals(listOf(true), ready)
        assertTrue(engine.loaded)
        engine.release()
        assertFalse(engine.loaded)
        assertEquals(listOf(true, false), ready)
    }

    @Test fun evictDropsRecognizerWithoutRevokingReady() {
        val released = AtomicInteger(); val ready = mutableListOf<Boolean>()
        val engine = SharedEngine(
            prepare = {
                object : Recognizer {
                    override fun transcribe(samples: FloatArray) = "ok"
                    override fun release() { released.incrementAndGet() }
                }
            },
            ready = { _, value -> ready += value },
        )
        engine.load(folder.root)
        assertTrue(engine.loaded)
        engine.evict()
        assertFalse(engine.loaded)
        assertEquals(1, released.get())
        assertEquals(listOf(true), ready)
    }

    @Test fun pcmIsScaledToUnitFloats() {
        var seen = FloatArray(0)
        val engine = SharedEngine({ object : Recognizer {
            override fun transcribe(samples: FloatArray): String { seen = samples; return "" }
            override fun release() { }
        } }, { _, _ -> })
        engine.transcribe(folder.root, shortArrayOf(Short.MIN_VALUE, 0, 16384, 99), 3)
        assertEquals(listOf(-1f, 0f, 0.5f), seen.toList())
    }

    @Test fun aFailedLoadIsRetriedAndNeverMarksReady() {
        var attempts = 0; val ready = mutableListOf<Boolean>()
        val engine = SharedEngine({
            attempts += 1
            if (attempts == 1) error("model_integrity")
            object : Recognizer { override fun transcribe(samples: FloatArray) = "ok"; override fun release() { } }
        }, { _, value -> ready += value })
        assertTrue(runCatching { engine.load(folder.root) }.isFailure)
        assertTrue(ready.isEmpty())
        engine.load(folder.root)
        assertEquals(listOf(true), ready)
    }

    @Test fun microphoneHasOneOwner() {
        val app = Any(); val keyboard = Any()
        assertTrue(DictationMicrophone.claim(app))
        assertFalse(DictationMicrophone.claim(keyboard))
        DictationMicrophone.release(keyboard)
        assertTrue(DictationMicrophone.busy())
        DictationMicrophone.release(app)
        assertTrue(DictationMicrophone.claim(keyboard))
        DictationMicrophone.release(keyboard)
        assertFalse(DictationMicrophone.busy())
    }

    @Test fun levelFollowsLoudness() {
        assertEquals(0f, pcmLevel(ShortArray(160), 160))
        assertEquals(1f, pcmLevel(ShortArray(160) { Short.MAX_VALUE }, 160))
        assertTrue(pcmLevel(ShortArray(160) { 2000 }, 160) in 0.1f..0.5f)
    }

    @Test fun modelFilesMustMatchTheirPinnedSizeAndHash() {
        val directory = folder.newFolder("dictation", DictationModel.ID)
        val names = listOf("decoder.int8.onnx", "encoder.int8.onnx", "joiner.int8.onnx", "tokens.txt", "LICENSE.pdf", "Notice.txt")
        val files = names.map { name ->
            val bytes = name.toByteArray()
            File(directory, name).writeBytes(bytes)
            ModelFile(name, bytes.size.toLong(), MessageDigest.getInstance("SHA-256").digest(bytes)
                .joinToString("") { "%02x".format(it) })
        }
        assertEquals(directory, DictationModel.directory(folder.root))
        assertTrue(DictationModel.verify(directory, DictationModel.accepted(files)))
        File(directory, "tokens.txt").writeText("tokens.tx!")
        assertFalse(DictationModel.verify(directory, files))
        assertTrue(runCatching { DictationModel.accepted(files.drop(1)) }.isFailure)
        assertTrue(runCatching { DictationModel.accepted(files.map { it.copy(name = "../" + it.name) }) }.isFailure)
        assertFalse(DictationModel.installed(directory))
    }
}
