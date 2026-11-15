use std::sync::{atomic::{AtomicU32, Ordering}, Arc};

/// RMS of the most recent microphone buffer. This is measured input, not speech detection.
#[derive(Clone, Default)]
pub(crate) struct AudioLevel(Arc<AtomicU32>);
impl AudioLevel {
    pub fn observe<T>(&self, samples: &[T]) where T: cpal::SizedSample, f32: cpal::FromSample<T> {
        let energy = samples.iter().map(|sample| sample.to_sample::<f32>().powi(2)).sum::<f32>();
        let rms = (energy / samples.len().max(1) as f32).sqrt();
        self.0.store(if rms.is_finite() { rms.clamp(0.0, 1.0).to_bits() } else { 0 }, Ordering::Relaxed);
    }
    pub fn value(&self) -> f32 { f32::from_bits(self.0.load(Ordering::Relaxed)) }
}
