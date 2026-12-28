//! M1: a deliberately OS-independent, dry-run agent scheduler.
//! No screen or microphone capture, networking, or native action dispatch.
use std::{
    future::Future,
    pin::Pin,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{sync::{mpsc, watch}, time::{self, Instant}};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Frame {
    pub sequence: u64,
    pub revision: u64,
    pub observed_at: Instant,
    pub target: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Intent {
    pub generation: u64,
    pub target: u32,
    pub submitted_at: Instant,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Snapshot {
    pub frame: Frame,
    pub intent: Intent,
}

impl Snapshot {
    fn key(self) -> (u64, u64) {
        (self.frame.revision, self.intent.generation)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Command {
    pub generation: u64,
    pub revision: u64,
    pub observed_at: Instant,
    pub target: u32,
}

impl Snapshot {
    pub fn command(self) -> Command {
        Command {
            generation: self.intent.generation,
            revision: self.frame.revision,
            observed_at: self.frame.observed_at,
            target: self.intent.target,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    Stopped,
    NonIncreasingFrame,
    RevisionRegression,
    RevisionMismatch,
    InvalidTimestamp,
    GenerationExhausted,
    AlreadyRunning,
    NoState,
    Superseded,
    StaleUi,
    Expired,
    InvalidTarget,
    Duplicate,
    InvalidConfig,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    DryRunCommitted,
    Rejected(Error),
    Cancelled,
    TimedOut,
    ModelFailed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Event {
    pub generation: u64,
    pub revision: u64,
    pub outcome: Outcome,
    pub latency: Duration,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Metrics {
    pub observed_frames: u64,
    pub overwritten_frames: u64,
    pub inferences: u64,
    pub cancelled: u64,
    pub committed: u64,
    pub discarded_events: u64,
}

struct State {
    active: bool,
    running: bool,
    frame: Option<Frame>,
    intent: Option<Intent>,
    consumed_sequence: Option<u64>,
    committed_generation: Option<u64>,
    metrics: Metrics,
}

struct Inner {
    state: Mutex<State>,
    // A unit-valued watch channel coalesces wakeups; the authoritative
    // latest frame and intent are read atomically under the mutex.
    changed: watch::Sender<()>,
}

#[derive(Clone)]
pub struct Agent(Arc<Inner>);

#[derive(Clone, Copy, Debug)]
pub struct Config {
    pub max_frame_age: Duration,
    pub inference_timeout: Duration,
}

impl Default for Config {
    fn default() -> Self {
        Self { max_frame_age: Duration::from_secs(1), inference_timeout: Duration::from_secs(2) }
    }
}

impl Agent {
    pub fn new() -> Self {
        let (changed, _) = watch::channel(());
        Self(Arc::new(Inner {
            state: Mutex::new(State {
                active: true, running: false, frame: None, intent: None,
                consumed_sequence: None, committed_generation: None, metrics: Metrics::default(),
            }),
            changed,
        }))
    }

    pub fn observe(&self, frame: Frame) -> Result<(), Error> {
        let mut s = self.0.state.lock().expect("state lock poisoned");
        if !s.active { return Err(Error::Stopped); }
        if frame.observed_at > Instant::now() { return Err(Error::InvalidTimestamp); }
        if let Some(old) = s.frame {
            if frame.sequence <= old.sequence { return Err(Error::NonIncreasingFrame); }
            if frame.observed_at < old.observed_at { return Err(Error::InvalidTimestamp); }
            if frame.revision < old.revision { return Err(Error::RevisionRegression); }
            if frame.revision == old.revision && frame.target != old.target {
                return Err(Error::RevisionMismatch);
            }
            if s.consumed_sequence != Some(old.sequence) {
                s.metrics.overwritten_frames = s.metrics.overwritten_frames.saturating_add(1);
            }
        }
        s.frame = Some(frame);
        s.metrics.observed_frames = s.metrics.observed_frames.saturating_add(1);
        self.0.changed.send_replace(());
        Ok(())
    }

    pub fn instruct(&self, target: u32) -> Result<Intent, Error> {
        let mut s = self.0.state.lock().expect("state lock poisoned");
        if !s.active { return Err(Error::Stopped); }
        let generation = match s.intent {
            Some(i) => i.generation.checked_add(1).ok_or(Error::GenerationExhausted)?,
            None => 1,
        };
        let intent = Intent { generation, target, submitted_at: Instant::now() };
        s.intent = Some(intent);
        self.0.changed.send_replace(());
        Ok(intent)
    }

    /// Stop is irreversible for this session. Start a fresh Agent to resume.
    pub fn stop(&self) {
        let mut s = self.0.state.lock().expect("state lock poisoned");
        s.active = false;
        self.0.changed.send_replace(());
    }

    pub fn metrics(&self) -> Metrics {
        self.0.state.lock().expect("state lock poisoned").metrics
    }

    fn active(&self) -> bool {
        self.0.state.lock().expect("state lock poisoned").active
    }

    fn snapshot(&self) -> Option<Snapshot> {
        let s = self.0.state.lock().expect("state lock poisoned");
        if !s.active { return None; }
        let intent = s.intent?;
        if s.committed_generation == Some(intent.generation) { return None; }
        Some(Snapshot { frame: s.frame?, intent })
    }

    fn begin(&self, snap: Snapshot) {
        let mut s = self.0.state.lock().expect("state lock poisoned");
        s.consumed_sequence = Some(snap.frame.sequence);
        s.metrics.inferences = s.metrics.inferences.saturating_add(1);
    }

    /// Only commits a dry-run record. State validation and deduplication are atomic.
    /// Never assume the same guarantee extends to external OS events.
    fn commit(&self, snap: Snapshot, cmd: Command, max_age: Duration) -> Outcome {
        let mut s = self.0.state.lock().expect("state lock poisoned");
        let result = (|| {
            if !s.active { return Err(Error::Stopped); }
            let intent = s.intent.ok_or(Error::NoState)?;
            let frame = s.frame.ok_or(Error::NoState)?;
            if cmd.generation != snap.intent.generation ||
                cmd.generation != intent.generation { return Err(Error::Superseded); }
            if cmd.revision != snap.frame.revision ||
                cmd.revision != frame.revision { return Err(Error::StaleUi); }
            if cmd.observed_at != snap.frame.observed_at { return Err(Error::InvalidTimestamp); }
            if Instant::now().saturating_duration_since(snap.frame.observed_at) > max_age {
                return Err(Error::Expired);
            }
            if cmd.target != snap.intent.target ||
                cmd.target != intent.target || cmd.target != frame.target {
                return Err(Error::InvalidTarget);
            }
            if s.committed_generation == Some(intent.generation) { return Err(Error::Duplicate); }
            s.committed_generation = Some(intent.generation);
            s.metrics.committed = s.metrics.committed.saturating_add(1);
            Ok(())
        })();
        match result {
            Ok(()) => Outcome::DryRunCommitted,
            Err(error) => Outcome::Rejected(error),
        }
    }

    fn report(&self, tx: &mpsc::Sender<Event>, snap: Snapshot, outcome: Outcome) {
        let event = Event {
            generation: snap.intent.generation, revision: snap.frame.revision,
            outcome, latency: Instant::now().saturating_duration_since(snap.intent.submitted_at),
        };
        let mut s = self.0.state.lock().expect("state lock poisoned");
        if outcome == Outcome::Cancelled {
            s.metrics.cancelled = s.metrics.cancelled.saturating_add(1);
        }
        if tx.try_send(event).is_err() {
            s.metrics.discarded_events = s.metrics.discarded_events.saturating_add(1);
        }
    }

    /// Exactly one worker per Agent. Caller supplies a bounded telemetry channel.
    /// The model future must be cancellation-safe; dropping it does not necessarily
    /// cancel work on a remote inference server.
    pub async fn run<M: Model>(&self, model: &M, cfg: Config, tx: mpsc::Sender<Event>) -> Result<(), Error> {
        if cfg.max_frame_age.is_zero() || cfg.inference_timeout.is_zero() {
            return Err(Error::InvalidConfig);
        }
        {
            let mut s = self.0.state.lock().expect("state lock poisoned");
            if s.running { return Err(Error::AlreadyRunning); }
            if !s.active { return Err(Error::Stopped); }
            s.running = true;
        }
        let _guard = WorkerGuard(self.clone());
        let mut changes = self.0.changed.subscribe();
        let mut previous = None;
        while self.active() {
            let _ = changes.borrow_and_update();
            let snap = match self.snapshot() {
                Some(snap) if previous != Some(snap.key()) => snap,
                _ => {
                    if changes.changed().await.is_err() { break; }
                    continue;
                }
            };
            previous = Some(snap.key());
            self.begin(snap);
            let inference = model.infer(snap);
            let deadline = time::sleep(cfg.inference_timeout);
            tokio::pin!(inference, deadline);
            let outcome = loop {
                // Commit rechecks the current state under lock, even if result
                // and update are ready simultaneously. Unbiased selection avoids
                // starving inference during continuous frame notifications.
                tokio::select! {
                    _ = &mut deadline => break Outcome::TimedOut,
                    update = changes.changed() => {
                        if update.is_err() || self.snapshot().map(Snapshot::key) != Some(snap.key()) {
                            break Outcome::Cancelled;
                        }
                    }
                    result = &mut inference => {
                        break match result {
                            Ok(cmd) => self.commit(snap, cmd, cfg.max_frame_age),
                            Err(_) => Outcome::ModelFailed,
                        };
                    }
                }
            };
            self.report(&tx, snap, outcome);
        }
        Ok(())
    }
}

impl Default for Agent {
    fn default() -> Self { Self::new() }
}

struct WorkerGuard(Agent);
impl Drop for WorkerGuard {
    fn drop(&mut self) {
        self.0.0.state.lock().expect("state lock poisoned").running = false;
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ModelError;

pub type Inference<'a> = Pin<Box<dyn Future<Output = Result<Command, ModelError>> + Send + 'a>>;
pub trait Model: Send + Sync {
    fn infer(&self, snapshot: Snapshot) -> Inference<'_>;
}

/// Explicitly artificial latency; no AI inference occurs.
pub struct MockModel(pub Duration);
impl Model for MockModel {
    fn infer(&self, snapshot: Snapshot) -> Inference<'_> {
        Box::pin(async move {
            time::sleep(self.0).await;
            Ok(snapshot.command())
        })
    }
}

#[cfg(test)]
mod gate_tests {
    use super::*;

    fn state() -> (Agent, Snapshot) {
        let a = Agent::new();
        a.observe(Frame { sequence: 1, revision: 1, observed_at: Instant::now(), target: 7 }).unwrap();
        a.instruct(7).unwrap();
        let snap = a.snapshot().unwrap();
        (a, snap)
    }

    #[test]
    fn duplicate_commit_is_rejected_atomically() {
        let (a, snap) = state();
        let cmd = snap.command();
        assert_eq!(a.commit(snap, cmd, Duration::from_secs(1)), Outcome::DryRunCommitted);
        assert_eq!(a.commit(snap, cmd, Duration::from_secs(1)), Outcome::Rejected(Error::Duplicate));
    }

    #[test]
    fn generation_change_is_checked_at_commit_boundary() {
        let (a, snap) = state();
        a.instruct(7).unwrap();
        assert_eq!(a.commit(snap, snap.command(), Duration::from_secs(1)), Outcome::Rejected(Error::Superseded));
    }

    #[test]
    fn changed_ui_is_checked_at_commit_boundary() {
        let (a, snap) = state();
        a.observe(Frame { sequence: 2, revision: 2, observed_at: Instant::now(), target: 7 }).unwrap();
        assert_eq!(a.commit(snap, snap.command(), Duration::from_secs(1)), Outcome::Rejected(Error::StaleUi));
    }

    #[test]
    fn model_cannot_rewrite_capture_timestamp() {
        let (a, snap) = state();
        let mut cmd = snap.command();
        cmd.observed_at += Duration::from_secs(2);
        assert_eq!(a.commit(snap, cmd, Duration::from_secs(1)), Outcome::Rejected(Error::InvalidTimestamp));
    }
}
