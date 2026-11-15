//! Continuous bounded microphone stream for notes. No audio reaches disk.
use crate::audio_level::AudioLevel;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc,
};
use std::time::{Duration, Instant};

pub struct NoteCapture(mpsc::Sender<()>, AudioLevel);
impl Drop for NoteCapture {
    fn drop(&mut self) {
        let _ = self.0.send(());
    }
}
impl NoteCapture {
    pub fn level(&self) -> f32 { self.1.value() }
    pub fn stop_signal(&self) -> mpsc::Sender<()> {
        self.0.clone()
    }
    pub fn start() -> Result<(Self, mpsc::Receiver<Result<Vec<u8>, String>>), String> {
        let (stop, stopped) = mpsc::channel();
        let (sender, receiver) = mpsc::sync_channel(2);
        let (ready, started) = mpsc::channel();
        let level = AudioLevel::default();
        let measured = level.clone();
        std::thread::spawn(move || {
            let run = || -> Result<(), String> {
                let device = cpal::default_host()
                    .default_input_device()
                    .ok_or("microphone")?;
                let supported = device.default_input_config().map_err(|_| "microphone")?;
                let config: cpal::StreamConfig = supported.clone().into();
                let failed = Arc::new(AtomicBool::new(false));
                let buffer = Arc::new(std::sync::Mutex::new(Segment::new(config.sample_rate.0)));
                let stream = match supported.sample_format() {
                    cpal::SampleFormat::F32 => stream::<f32>(
                        &device,
                        &config,
                        buffer.clone(),
                        sender.clone(),
                        failed.clone(),
                        measured.clone(),
                    ),
                    cpal::SampleFormat::I16 => stream::<i16>(
                        &device,
                        &config,
                        buffer.clone(),
                        sender.clone(),
                        failed.clone(),
                        measured.clone(),
                    ),
                    cpal::SampleFormat::U16 => stream::<u16>(
                        &device,
                        &config,
                        buffer.clone(),
                        sender.clone(),
                        failed.clone(),
                        measured.clone(),
                    ),
                    _ => return Err("microphone".into()),
                }?;
                stream.play().map_err(|_| "microphone")?;
                let _ = ready.send(Ok(()));
                let deadline = Instant::now() + Duration::from_secs(3 * 60 * 60);
                loop {
                    if !matches!(
                        stopped.recv_timeout(Duration::from_millis(100)),
                        Err(mpsc::RecvTimeoutError::Timeout)
                    ) || Instant::now() >= deadline
                    {
                        break;
                    }
                    if failed.load(Ordering::Relaxed) {
                        return Err("microphone".into());
                    }
                }
                drop(stream);
                let tail = buffer.lock().map_err(|_| "runtime")?.take();
                if !tail.is_empty() {
                    sender.send(Ok(tail)).map_err(|_| "cancelled")?;
                }
                Ok(())
            };
            if let Err(reason) = run() {
                let _ = ready.send(Err(reason.clone()));
                let _ = sender.send(Err(reason));
            }
        });
        started
            .recv_timeout(Duration::from_secs(10))
            .map_err(|_| "microphone")??;
        Ok((Self(stop, level), receiver))
    }
}
struct Segment {
    pcm: Vec<u8>,
    rate: u32,
    position: u64,
    silence: usize,
}
impl Segment {
    fn new(rate: u32) -> Self {
        Self {
            pcm: Vec::new(),
            rate,
            position: 0,
            silence: 0,
        }
    }
    fn push(&mut self, sample: f32) -> bool {
        self.position += 16000;
        while self.position >= self.rate as u64 {
            self.position -= self.rate as u64;
            let value = (sample.clamp(-1.0, 1.0) * 32767.0) as i16;
            self.pcm.extend_from_slice(&value.to_le_bytes());
            self.silence = if sample.abs() < 0.01 {
                self.silence + 1
            } else {
                0
            };
        }
        self.pcm.len() >= 30 * 32000 || (self.pcm.len() >= 15 * 32000 && self.silence >= 8000)
    }
    fn take(&mut self) -> Vec<u8> {
        self.silence = 0;
        std::mem::take(&mut self.pcm)
    }
}
fn stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    buffer: Arc<std::sync::Mutex<Segment>>,
    sender: mpsc::SyncSender<Result<Vec<u8>, String>>,
    failed: Arc<AtomicBool>,
    level: AudioLevel,
) -> Result<cpal::Stream, String>
where
    T: cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    let channels = config.channels as usize;
    let error = failed.clone();
    device
        .build_input_stream(
            config,
            move |data: &[T], _| {
                level.observe(data);
                if failed.load(Ordering::Relaxed) {
                    return;
                }
                let Ok(mut segment) = buffer.lock() else {
                    failed.store(true, Ordering::Relaxed);
                    return;
                };
                for frame in data.chunks_exact(channels) {
                    let sample =
                        frame.iter().map(|s| s.to_sample::<f32>()).sum::<f32>() / channels as f32;
                    if segment.push(sample) && sender.try_send(Ok(segment.take())).is_err() {
                        // Never drop a segment silently or grow an unbounded inference queue.
                        failed.store(true, Ordering::Relaxed);
                        break;
                    }
                }
            },
            move |_| {
                error.store(true, Ordering::Relaxed);
            },
            None,
        )
        .map_err(|_| "microphone".into())
}
