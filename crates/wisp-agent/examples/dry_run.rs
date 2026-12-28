use std::time::Duration;
use tokio::{sync::mpsc, time::{self, Instant}};
use wisp_agent::{Agent, Config, Frame, MockModel};

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let agent = Agent::new();
    let (tx, mut rx) = mpsc::channel(16);
    let worker = agent.clone();
    let task = tokio::spawn(async move {
        worker.run(&MockModel(Duration::from_millis(80)), Config::default(), tx).await
    });
    agent.observe(Frame { sequence: 1, revision: 1, observed_at: Instant::now(), target: 7 }).expect("frame");
    agent.instruct(7).expect("intent");
    // Simulate changing your mind while the first request runs.
    time::sleep(Duration::from_millis(30)).await;
    agent.instruct(7).expect("new intent");
    for _ in 0..2 {
        match time::timeout(Duration::from_secs(3), rx.recv()).await {
            Ok(Some(event)) => println!("generation {}: {:?} ({:.1} ms)", event.generation, event.outcome, event.latency.as_secs_f64()*1000.0),
            _ => { eprintln!("event unavailable"); break; }
        }
    }
    agent.stop();
    task.await?.expect("worker");
    println!("metrics: {:?}", agent.metrics());
    Ok(())
}
