//! Native microphone capture. The audio device lives on its owner thread.
//! Frames are bounded in RAM and resampled to the core's 16 kHz mono contract.
use crate::audio_level::AudioLevel;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::{mpsc, Arc, Mutex};

pub struct Capture {
    level: AudioLevel,
    finished: Arc<std::sync::atomic::AtomicBool>,
    stop: mpsc::Sender<()>,
    result: mpsc::Receiver<Result<Vec<u8>, String>>,
}
impl Capture {
    pub fn start() -> Result<Self, String> {
        let (stop, stopped) = mpsc::channel();
        let (result, outcome) = mpsc::channel();
        let (ready, started) = mpsc::channel();
        let level = AudioLevel::default();
        let measured = level.clone();
        let finished = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let done = finished.clone();
        std::thread::spawn(move || {
            let run = || -> Result<Vec<u8>, String> {
                let device = cpal::default_host()
                    .default_input_device()
                    .ok_or("microphone")?;
                let supported = device.default_input_config().map_err(|_| "microphone")?;
                let rate = supported.sample_rate().0;
                let channels = supported.channels() as usize;
                let frames = Arc::new(Mutex::new(Vec::<f32>::new()));
                let failed = Arc::new(std::sync::atomic::AtomicBool::new(false));
                let config: cpal::StreamConfig = supported.clone().into();
                let stream = match supported.sample_format() {
                    cpal::SampleFormat::F32 => {
                        stream::<f32>(&device, &config, frames.clone(), failed.clone(), measured.clone())
                    }
                    cpal::SampleFormat::I16 => {
                        stream::<i16>(&device, &config, frames.clone(), failed.clone(), measured.clone())
                    }
                    cpal::SampleFormat::U16 => {
                        stream::<u16>(&device, &config, frames.clone(), failed.clone(), measured.clone())
                    }
                    _ => return Err("microphone".into()),
                }?;
                stream.play().map_err(|_| "microphone")?;
                let _ = ready.send(Ok(()));
                let deadline = std::time::Instant::now() + std::time::Duration::from_secs(55);
                while std::time::Instant::now() < deadline && !failed.load(std::sync::atomic::Ordering::Relaxed) {
                    if !matches!(stopped.recv_timeout(std::time::Duration::from_millis(100)), Err(mpsc::RecvTimeoutError::Timeout)) { break; }
                }
                drop(stream);
                if failed.load(std::sync::atomic::Ordering::Relaxed) {
                    return Err("microphone".into());
                }
                let samples = frames.lock().map_err(|_| "runtime")?;
                let count = samples.len() / channels;
                let output_len = (count as u64 * 16000 / rate as u64) as usize;
                let mut pcm = Vec::with_capacity(output_len * 2);
                for index in 0..output_len.min(55 * 16000) {
                    let source = index as f64 * rate as f64 / 16000.0;
                    let a = source.floor() as usize;
                    let b = (a + 1).min(count - 1);
                    let mono = |frame: usize| {
                        samples[frame * channels..(frame + 1) * channels]
                            .iter()
                            .sum::<f32>()
                            / channels as f32
                    };
                    let value = mono(a) + (mono(b) - mono(a)) * source.fract() as f32;
                    pcm.extend_from_slice(
                        &((value.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes(),
                    );
                }
                Ok(pcm)
            };
            let value = run();
            if let Err(reason) = &value {
                let _ = ready.send(Err(reason.clone()));
            }
            let _ = result.send(value);
            done.store(true, std::sync::atomic::Ordering::Release);
        });
        started
            .recv_timeout(std::time::Duration::from_secs(10))
            .map_err(|_| "microphone")??;
        Ok(Self {
            level, finished,
            stop,
            result: outcome,
        })
    }
    pub fn level(&self) -> f32 { self.level.value() }
    pub fn finished(&self) -> bool { self.finished.load(std::sync::atomic::Ordering::Acquire) }
    pub fn finish(self) -> Result<Vec<u8>, String> {
        let _ = self.stop.send(());
        self.result.recv().map_err(|_| "microphone")?
    }
}
impl Drop for Capture {
    fn drop(&mut self) {
        let _ = self.stop.send(());
    }
}
fn stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    frames: Arc<Mutex<Vec<f32>>>,
    failed: Arc<std::sync::atomic::AtomicBool>,
    level: AudioLevel,
) -> Result<cpal::Stream, String>
where
    T: cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    let maximum = 55 * config.sample_rate.0 as usize * config.channels as usize;
    device
        .build_input_stream(
            config,
            move |data: &[T], _| {
                level.observe(data);
                if let Ok(mut buffer) = frames.lock() {
                    let count = data.len().min(maximum.saturating_sub(buffer.len()));
                    buffer.extend(data[..count].iter().map(|sample| sample.to_sample::<f32>()));
                }
            },
            move |_| {
                failed.store(true, std::sync::atomic::Ordering::Relaxed);
            },
            None,
        )
        .map_err(|_| "microphone".into())
}
