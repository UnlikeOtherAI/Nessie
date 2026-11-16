//! The one segment cutting rule for continuous capture, shared by notes and
//! shortcut dictation: 16 kHz mono PCM, closed at 30 s, or at 15 s or more once
//! half a second of near-silence lets the cut fall between words.
pub const RATE: u64 = 16000;
const LONGEST: usize = 30 * RATE as usize * 2;
const SHORTEST: usize = 15 * RATE as usize * 2;
const PAUSE: usize = RATE as usize / 2;

#[derive(Debug, PartialEq, Eq)]
pub enum Push {
    Continue,
    /// The current segment is complete; take it before pushing more.
    Close,
    /// The recording reached its limit; this sample was not kept.
    Full,
}
pub struct Segment {
    pcm: Vec<u8>,
    rate: u32,
    position: u64,
    silence: usize,
    recorded: u64,
    limit: u64,
}
impl Segment {
    /// `rate` is the device rate; `limit` bounds the whole recording in 16 kHz samples.
    pub fn new(rate: u32, limit: u64) -> Self {
        Self { pcm: Vec::new(), rate, position: 0, silence: 0, recorded: 0, limit }
    }
    pub fn push(&mut self, sample: f32) -> Push {
        self.position += RATE;
        while self.position >= self.rate as u64 {
            self.position -= self.rate as u64;
            if self.recorded >= self.limit {
                return Push::Full;
            }
            self.recorded += 1;
            let value = (sample.clamp(-1.0, 1.0) * 32767.0) as i16;
            self.pcm.extend_from_slice(&value.to_le_bytes());
            self.silence = if sample.abs() < 0.01 { self.silence + 1 } else { 0 };
        }
        if self.pcm.len() >= LONGEST || (self.pcm.len() >= SHORTEST && self.silence >= PAUSE) {
            Push::Close
        } else {
            Push::Continue
        }
    }
    pub fn take(&mut self) -> Vec<u8> {
        self.silence = 0;
        std::mem::take(&mut self.pcm)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn feed(segment: &mut Segment, sample: f32, seconds: f64) -> Option<usize> {
        for index in 0..(seconds * RATE as f64) as usize {
            if segment.push(sample) == Push::Close {
                return Some(index + 1);
            }
        }
        None
    }
    #[test]
    fn speech_closes_at_thirty_seconds() {
        let mut segment = Segment::new(16000, u64::MAX);
        assert_eq!(feed(&mut segment, 0.5, 31.0), Some(30 * 16000));
        assert_eq!(segment.take().len(), 30 * 32000);
        assert!(segment.take().is_empty());
    }
    #[test]
    fn a_pause_after_fifteen_seconds_closes_early() {
        let mut segment = Segment::new(16000, u64::MAX);
        assert_eq!(feed(&mut segment, 0.5, 15.0), None);
        // Half a second of near-silence is 8000 samples at 16 kHz.
        assert_eq!(feed(&mut segment, 0.0, 1.0), Some(8000));
    }
    #[test]
    fn a_pause_before_fifteen_seconds_does_not_close() {
        let mut segment = Segment::new(16000, u64::MAX);
        assert_eq!(feed(&mut segment, 0.5, 5.0), None);
        assert_eq!(feed(&mut segment, 0.0, 9.0), None);
    }
    #[test]
    fn device_rate_is_resampled_to_sixteen_kilohertz() {
        let mut segment = Segment::new(48000, u64::MAX);
        for _ in 0..48000 {
            segment.push(0.5);
        }
        assert_eq!(segment.take().len(), 32000);
    }
    #[test]
    fn the_limit_keeps_no_sample_beyond_it() {
        let mut segment = Segment::new(16000, 100);
        for _ in 0..100 {
            assert_eq!(segment.push(0.5), Push::Continue);
        }
        assert_eq!(segment.push(0.5), Push::Full);
        assert_eq!(segment.take().len(), 200);
    }
}
