use std::path::Path;
pub type Engine = transcribe_cpp::Session;
pub fn load(directory: &Path) -> Result<Engine, String> {
    transcribe_cpp::disable_logging();
    transcribe_cpp::Model::load(directory.join("model.gguf"))
        .and_then(|model| model.session())
        .map_err(|_| "runtime".into())
}
pub fn transcribe(engine: &mut Engine, pcm: &[u8]) -> Result<String, String> {
    if pcm.is_empty() || !pcm.len().is_multiple_of(2) || pcm.len() > 55 * 16000 * 2 {
        return Err("audio".into());
    }
    let samples: Vec<f32> = pcm
        .as_chunks::<2>()
        .0
        .iter()
        .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0)
        .collect();
    engine
        .run(&samples, &transcribe_cpp::RunOptions::default())
        .map(|result| result.text)
        .map_err(|_| "transcription".into())
}
