//! Continuous bounded microphone stream for notes and shortcut dictation. Closed
//! segments leave through a bounded queue; no audio reaches disk.
use crate::audio_level::AudioLevel;
use crate::segment::{Push, Segment, RATE};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc, Mutex,
};
use std::time::{Duration, Instant};

/// One closed segment. The last one sent is the `tail`, possibly empty, after
/// which the queue closes.
pub struct Audio {
    pub pcm: Vec<u8>,
    pub tail: bool,
}
pub type Segments = mpsc::Receiver<Result<Audio, String>>;
#[derive(Clone, Default)]
struct Flags {
    device: Arc<AtomicBool>,
    behind: Arc<AtomicBool>,
    full: Arc<AtomicBool>,
}
pub struct SegmentCapture(mpsc::Sender<()>, AudioLevel);
impl Drop for SegmentCapture {
    fn drop(&mut self) {
        let _ = self.0.send(());
    }
}
impl SegmentCapture {
    pub fn level(&self) -> f32 {
        self.1.value()
    }
    pub fn stop_signal(&self) -> mpsc::Sender<()> {
        self.0.clone()
    }
    /// Records until stopped or `seconds` of audio. Two closed segments may
    /// wait for recognition; a third fails the recording rather than drop audio.
    pub fn start(seconds: u64) -> Result<(Self, Segments), String> {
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
                let flags = Flags::default();
                let buffer = Arc::new(Mutex::new(Segment::new(
                    config.sample_rate.0,
                    seconds * RATE,
                )));
                let input = Input { buffer: buffer.clone(), sender: sender.clone(), flags: flags.clone(), level: measured.clone() };
                let stream = match supported.sample_format() {
                    cpal::SampleFormat::F32 => stream::<f32>(&device, &config, input),
                    cpal::SampleFormat::I16 => stream::<i16>(&device, &config, input),
                    cpal::SampleFormat::U16 => stream::<u16>(&device, &config, input),
                    _ => return Err("microphone".into()),
                }?;
                stream.play().map_err(|_| "microphone")?;
                let _ = ready.send(Ok(()));
                // The sample limit ends the recording; the clock only guards a stalled device.
                let deadline = Instant::now() + Duration::from_secs(seconds + 60);
                loop {
                    if !matches!(
                        stopped.recv_timeout(Duration::from_millis(100)),
                        Err(mpsc::RecvTimeoutError::Timeout)
                    ) || flags.full.load(Ordering::Relaxed)
                        || Instant::now() >= deadline
                    {
                        break;
                    }
                    if flags.device.load(Ordering::Relaxed) {
                        return Err("microphone".into());
                    }
                    if flags.behind.load(Ordering::Relaxed) {
                        return Err("transcription".into());
                    }
                }
                drop(stream);
                if flags.behind.load(Ordering::Relaxed) {
                    return Err("transcription".into());
                }
                let pcm = buffer.lock().map_err(|_| "runtime")?.take();
                sender
                    .send(Ok(Audio { pcm, tail: true }))
                    .map_err(|_| "cancelled")?;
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
struct Input {
    buffer: Arc<Mutex<Segment>>,
    sender: mpsc::SyncSender<Result<Audio, String>>,
    flags: Flags,
    level: AudioLevel,
}
fn stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    input: Input,
) -> Result<cpal::Stream, String>
where
    T: cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    let channels = config.channels as usize;
    let device_error = input.flags.device.clone();
    let Input { buffer, sender, flags, level } = input;
    device
        .build_input_stream(
            config,
            move |data: &[T], _| {
                level.observe(data);
                if flags.behind.load(Ordering::Relaxed) || flags.full.load(Ordering::Relaxed) {
                    return;
                }
                let Ok(mut segment) = buffer.lock() else {
                    flags.device.store(true, Ordering::Relaxed);
                    return;
                };
                for frame in data.chunks_exact(channels) {
                    let sample =
                        frame.iter().map(|s| s.to_sample::<f32>()).sum::<f32>() / channels as f32;
                    match segment.push(sample) {
                        Push::Continue => {}
                        Push::Close => {
                            let audio = Audio { pcm: segment.take(), tail: false };
                            if sender.try_send(Ok(audio)).is_err() {
                                // Never drop a segment silently or grow an unbounded inference queue.
                                flags.behind.store(true, Ordering::Relaxed);
                                break;
                            }
                        }
                        Push::Full => {
                            flags.full.store(true, Ordering::Relaxed);
                            break;
                        }
                    }
                }
            },
            move |_| {
                device_error.store(true, Ordering::Relaxed);
            },
            None,
        )
        .map_err(|_| "microphone".into())
}
