use std::time::Duration;
use tokio::{sync::mpsc, task, time::{self, Instant}};
use wisp_agent::*;

const TARGET: u32 = 7;
fn frame(seq: u64, revision: u64) -> Frame {
    Frame { sequence: seq, revision, observed_at: Instant::now(), target: TARGET }
}
fn setup() -> Agent {
    let a = Agent::new();
    a.observe(frame(1, 1)).unwrap();
    a.instruct(TARGET).unwrap();
    a
}
async fn started(a: &Agent, count: u64) {
    // Bounded by wall test progress, not paused clock.
    for _ in 0..1000 {
        if a.metrics().inferences >= count { return; }
        task::yield_now().await;
    }
    panic!("worker never started");
}
async fn receive(rx: &mut mpsc::Receiver<Event>) -> Event {
    time::timeout(Duration::from_secs(5), rx.recv()).await.unwrap().unwrap()
}
fn spawn(a: &Agent, model: impl Model + 'static, cfg: Config, tx: mpsc::Sender<Event>) -> task::JoinHandle<Result<(), Error>> {
    let a = a.clone();
    task::spawn(async move { a.run(&model, cfg, tx).await })
}
async fn finish(a: &Agent, worker: task::JoinHandle<Result<(), Error>>) {
    a.stop();
    time::timeout(Duration::from_secs(5), worker).await.unwrap().unwrap().unwrap();
}

#[test]
fn latest_slot_counts_overwrites_and_rejects_old_frames() {
    let a = Agent::new();
    for n in 1..=100 { a.observe(frame(n, 1)).unwrap(); }
    assert_eq!(a.metrics().observed_frames, 100);
    assert_eq!(a.metrics().overwritten_frames, 99);
    assert_eq!(a.observe(frame(99, 1)), Err(Error::NonIncreasingFrame));
}
#[test]
fn rejects_revision_regression_and_target_change_without_revision() {
    let a = Agent::new();
    a.observe(frame(1, 2)).unwrap();
    assert_eq!(a.observe(frame(2, 1)), Err(Error::RevisionRegression));
    let mut f = frame(2, 2);
    f.target = 99;
    assert_eq!(a.observe(f), Err(Error::RevisionMismatch));
}
#[test]
fn stop_is_irreversible() {
    let a = setup();
    a.stop();
    assert_eq!(a.instruct(TARGET), Err(Error::Stopped));
    assert_eq!(a.observe(frame(2, 2)), Err(Error::Stopped));
}
#[tokio::test(start_paused = true)]
async fn commits_once_without_retriggering_on_same_revision() {
    let a = setup();
    let (tx, mut rx) = mpsc::channel(8);
    let worker = spawn(&a, MockModel(Duration::from_millis(80)), Config::default(), tx);
    let event = receive(&mut rx).await;
    assert_eq!(event.outcome, Outcome::DryRunCommitted);
    a.observe(frame(2, 1)).unwrap();
    a.observe(frame(3, 2)).unwrap();
    time::sleep(Duration::from_millis(100)).await;
    assert_eq!(a.metrics().inferences, 1);
    assert_eq!(a.metrics().committed, 1);
    finish(&a, worker).await;
}
#[tokio::test(start_paused = true)]
async fn new_generation_cancels_previous_inference() {
    let a = setup();
    let (tx, mut rx) = mpsc::channel(8);
    let worker = spawn(&a, MockModel(Duration::from_millis(80)), Config::default(), tx);
    started(&a, 1).await;
    a.instruct(TARGET).unwrap();
    let old = receive(&mut rx).await;
    let new = receive(&mut rx).await;
    assert_eq!((old.generation, old.outcome), (1, Outcome::Cancelled));
    assert_eq!((new.generation, new.outcome), (2, Outcome::DryRunCommitted));
    finish(&a, worker).await;
}
#[tokio::test(start_paused = true)]
async fn ui_revision_cancels_old_inference() {
    let a = setup();
    let (tx, mut rx) = mpsc::channel(8);
    let worker = spawn(&a, MockModel(Duration::from_millis(80)), Config::default(), tx);
    started(&a, 1).await;
    a.observe(frame(2, 2)).unwrap();
    let old = receive(&mut rx).await;
    let new = receive(&mut rx).await;
    assert_eq!((old.revision, old.outcome), (1, Outcome::Cancelled));
    assert_eq!((new.revision, new.outcome), (2, Outcome::DryRunCommitted));
    finish(&a, worker).await;
}
#[tokio::test(start_paused = true)]
async fn mere_frame_refresh_does_not_cancel() {
    let a = setup();
    let (tx, mut rx) = mpsc::channel(8);
    let worker = spawn(&a, MockModel(Duration::from_millis(80)), Config::default(), tx);
    started(&a, 1).await;
    a.observe(frame(2, 1)).unwrap();
    assert_eq!(receive(&mut rx).await.outcome, Outcome::DryRunCommitted);
    assert_eq!(a.metrics().cancelled, 0);
    finish(&a, worker).await;
}
#[tokio::test(start_paused = true)]
async fn timeout_is_reported_without_retry_loop() {
    let a = setup();
    let (tx, mut rx) = mpsc::channel(8);
    let cfg = Config { inference_timeout: Duration::from_millis(20), ..Config::default() };
    let worker = spawn(&a, MockModel(Duration::from_millis(80)), cfg, tx);
    assert_eq!(receive(&mut rx).await.outcome, Outcome::TimedOut);
    a.observe(frame(2, 1)).unwrap();
    time::sleep(Duration::from_millis(100)).await;
    assert_eq!(a.metrics().inferences, 1);
    finish(&a, worker).await;
}
#[tokio::test(start_paused = true)]
async fn expired_snapshot_rejected() {
    let a = setup();
    let (tx, mut rx) = mpsc::channel(8);
    let cfg = Config { max_frame_age: Duration::from_millis(20), ..Config::default() };
    let worker = spawn(&a, MockModel(Duration::from_millis(80)), cfg, tx);
    assert_eq!(receive(&mut rx).await.outcome, Outcome::Rejected(Error::Expired));
    finish(&a, worker).await;
}
struct WrongTarget;
impl Model for WrongTarget {
    fn infer(&self, snap: Snapshot) -> Inference<'_> {
        Box::pin(async move {
            let mut cmd = snap.command();
            cmd.target += 1;
            Ok(cmd)
        })
    }
}
#[tokio::test(start_paused = true)]
async fn rejects_invalid_model_command() {
    let a = setup();
    let (tx, mut rx) = mpsc::channel(8);
    let worker = spawn(&a, WrongTarget, Config::default(), tx);
    assert_eq!(receive(&mut rx).await.outcome, Outcome::Rejected(Error::InvalidTarget));
    assert_eq!(a.metrics().committed, 0);
    finish(&a, worker).await;
}
#[tokio::test(start_paused = true)]
async fn shutdown_cancels_inflight_no_commit() {
    let a = setup();
    let (tx, mut rx) = mpsc::channel(8);
    let worker = spawn(&a, MockModel(Duration::from_secs(1)), Config::default(), tx);
    started(&a, 1).await;
    finish(&a, worker).await;
    assert_eq!(receive(&mut rx).await.outcome, Outcome::Cancelled);
    assert_eq!(a.metrics().committed, 0);
}
#[tokio::test(start_paused = true)]
async fn second_worker_rejected() {
    let a = setup();
    let (tx, _rx) = mpsc::channel(8);
    let worker = spawn(&a, MockModel(Duration::from_millis(80)), Config::default(), tx.clone());
    started(&a, 1).await;
    assert_eq!(a.run(&MockModel(Duration::ZERO), Config::default(), tx).await, Err(Error::AlreadyRunning));
    finish(&a, worker).await;
}
#[tokio::test(start_paused = true)]
async fn full_telemetry_channel_never_blocks_worker() {
    let a = setup();
    let (tx, _rx) = mpsc::channel(1);
    let worker = spawn(&a, MockModel(Duration::from_millis(80)), Config::default(), tx);
    started(&a, 1).await;
    time::sleep(Duration::from_millis(100)).await;
    a.instruct(TARGET).unwrap();
    started(&a, 2).await;
    time::sleep(Duration::from_millis(100)).await;
    assert_eq!(a.metrics().committed, 2);
    assert_eq!(a.metrics().discarded_events, 1);
    finish(&a, worker).await;
}
