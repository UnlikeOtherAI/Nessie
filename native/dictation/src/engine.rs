use sherpa_onnx::{OfflineRecognizer, OfflineRecognizerConfig, OfflineTransducerModelConfig};
use std::path::Path;

pub fn load(directory: &Path) -> Result<OfflineRecognizer, String> {
    let file = |name| Some(directory.join(name).to_string_lossy().into_owned());
    let mut config = OfflineRecognizerConfig::default();
    config.model_config.transducer = OfflineTransducerModelConfig {
        encoder: file("encoder.int8.onnx"),
        decoder: file("decoder.int8.onnx"),
        joiner: file("joiner.int8.onnx"),
    };
    config.model_config.tokens = file("tokens.txt");
    config.model_config.model_type = Some("nemo_transducer".into());
    config.model_config.provider = Some("cpu".into());
    config.model_config.num_threads = 2;
    config.decoding_method = Some("greedy_search".into());
    OfflineRecognizer::create(&config).ok_or_else(|| "runtime".into())
}
pub fn transcribe(engine: &OfflineRecognizer, pcm: &[u8]) -> Result<String, String> {
    // At most the same 55 seconds accepted by Nessie's composer. PCM never
    // reaches disk, logs or the hosted API.
    if pcm.is_empty() || pcm.len() % 2 != 0 || pcm.len() > 55 * 16000 * 2 {
        return Err("audio".into());
    }
    let samples: Vec<f32> = pcm
        .chunks_exact(2)
        .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0)
        .collect();
    let stream = engine.create_stream();
    stream.accept_waveform(16000, &samples);
    engine.decode(&stream);
    stream
        .get_result()
        .map(|r| r.text)
        .ok_or_else(|| "transcription".into())
}
