//! The one segment cutting rule for continuous capture, shared by notes and
//! shortcut dictation (every platform uses the same rule): 16 kHz mono PCM,
//! closed at 15 s or more once half a second of near-silence lets the cut fall
//! between words. A segment that reaches 30 s without such a pause is split at
//! the middle of its quietest 20 ms window within the last 5 s (lowest mean
//! |s|, ties to the latest); the samples after the split start the next
//! segment, so no sample is lost and none is repeated. The recording limit
//! ends a recording without a split.
pub const RATE: u64 = 16000;
const LONGEST: usize = 30 * RATE as usize * 2;
const SHORTEST: usize = 15 * RATE as usize * 2;
const PAUSE: usize = RATE as usize / 2;
/// 20 ms, searched within the last 5 s of a 30 s segment.
const WINDOW: usize = RATE as usize / 50;
const SEARCH: usize = 5 * RATE as usize;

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
    /// Byte offset where a full segment splits; the rest carries over.
    split: Option<usize>,
}
impl Segment {
    /// `rate` is the device rate; `limit` bounds the whole recording in 16 kHz samples.
    pub fn new(rate: u32, limit: u64) -> Self {
        Self { pcm: Vec::new(), rate, position: 0, silence: 0, recorded: 0, limit, split: None }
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
        if self.pcm.len() >= SHORTEST && self.silence >= PAUSE {
            self.split = None;
            Push::Close
        } else if self.pcm.len() >= LONGEST {
            self.split = Some(quietest_split(&self.pcm));
            Push::Close
        } else {
            Push::Continue
        }
    }
    /// The closed segment, or at Stop everything recorded. After a split the
    /// carried samples stay as the start of the next segment.
    pub fn take(&mut self) -> Vec<u8> {
        match self.split.take() {
            Some(at) => {
                let carry = self.pcm.split_off(at);
                self.silence = self.silence.min(carry.len() / 2);
                std::mem::replace(&mut self.pcm, carry)
            }
            None => {
                self.silence = 0;
                std::mem::take(&mut self.pcm)
            }
        }
    }
}
/// Byte offset of the middle of the quietest 20 ms window in the last 5 s.
fn quietest_split(pcm: &[u8]) -> usize {
    // Runs in the audio callback: read the last 5 s in place, without allocating.
    let samples = pcm.as_chunks::<2>().0;
    let first = samples.len() - SEARCH;
    let size = |index: usize| i16::from_le_bytes(samples[index]).unsigned_abs() as u32;
    let mut sum: u32 = (first..first + WINDOW).map(size).sum();
    let (mut best, mut start) = (sum, first);
    for next in first + 1..=samples.len() - WINDOW {
        sum = sum - size(next - 1) + size(next + WINDOW - 1);
        // Equal windows prefer the latest, keeping the carried audio short.
        if sum <= best {
            best = sum;
            start = next;
        }
    }
    (start + WINDOW / 2) * 2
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
    fn speech_closes_at_thirty_seconds_at_the_latest_of_equal_windows() {
        let mut segment = Segment::new(16000, u64::MAX);
        assert_eq!(feed(&mut segment, 0.5, 31.0), Some(30 * 16000));
        assert_eq!(segment.take().len(), (30 * 16000 - WINDOW / 2) * 2);
        // The other half window carries over; nothing else is left.
        assert_eq!(segment.take().len(), WINDOW / 2 * 2);
        assert!(segment.take().is_empty());
    }
    fn level(pcm: &[u8]) -> Vec<i16> {
        pcm.as_chunks::<2>().0.iter().map(|b| i16::from_le_bytes(*b)).collect()
    }
    #[test]
    fn a_full_segment_splits_in_its_quiet_gap_and_carries_the_rest() {
        let mut segment = Segment::new(16000, u64::MAX);
        // A 40 ms gap, far too short for the pause rule, 2 s before the 30 s mark.
        let gap = 28 * 16000;
        let mut closed = None;
        for index in 0..31 * 16000 {
            let quiet = (gap..gap + 640).contains(&index);
            let sample = if quiet { 0.001 } else if index % 2 == 0 { 0.5 } else { -0.5 };
            if segment.push(sample) == Push::Close {
                closed = Some(index + 1);
                break;
            }
        }
        assert_eq!(closed, Some(30 * 16000));
        let head = level(&segment.take());
        // Ties inside the gap go to its latest 20 ms window, split at that window's middle.
        assert_eq!(head.len(), gap + 320 + WINDOW / 2);
        assert!(head[gap..].iter().all(|s| s.unsigned_abs() < 100));
        let carry = level(&segment.take());
        assert_eq!(head.len() + carry.len(), 30 * 16000);
        assert!(carry[..WINDOW / 2].iter().all(|s| s.unsigned_abs() < 100));
        assert!(carry[WINDOW / 2..].iter().all(|s| s.unsigned_abs() > 10000));
    }
    #[test]
    fn continuous_speech_loses_and_repeats_no_sample() {
        let value = |index: usize| 0.1 + (index % 20000) as f32 / 40000.0;
        let mut segment = Segment::new(16000, u64::MAX);
        let total = 95 * 16000;
        let mut out = Vec::new();
        for index in 0..total {
            // A distinct, never-quiet value per sample, so loss or repetition shows.
            if segment.push(value(index)) == Push::Close {
                let piece = level(&segment.take());
                assert!(piece.len() <= 30 * 16000);
                out.extend(piece);
            }
        }
        out.extend(level(&segment.take()));
        assert_eq!(out.len(), total);
        for (index, sample) in out.iter().enumerate() {
            assert_eq!(*sample, (value(index) * 32767.0) as i16, "sample {index}");
        }
    }
    #[test]
    fn the_recording_limit_ends_with_everything_left_and_no_split() {
        let mut segment = Segment::new(16000, 40 * 16000);
        assert_eq!(feed(&mut segment, 0.5, 30.0), Some(30 * 16000));
        let first = segment.take().len() / 2;
        assert_eq!(feed(&mut segment, 0.5, 10.0), None);
        assert_eq!(segment.push(0.5), Push::Full);
        assert_eq!(first + segment.take().len() / 2, 40 * 16000);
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
