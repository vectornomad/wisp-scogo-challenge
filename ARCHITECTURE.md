# Wisp Architecture — Decoupled, Controlled Agent Prototype

Taylor Denmark | December 23, 2026

Review scope updated December 27; see BENCHMARKS.md for the separate rerun.

## 1. Scope and design intent

The challenge asks for continuous screen observation, streaming speech and
sub-second computer-use actions. A sequential implementation waits for capture,
then inference, then execution. Wisp separates these responsibilities to avoid
processing obsolete observations. This checkpoint provides three layers of
evidence, not one interchangeable system:

| Layer | Implementation | Verification |
|---|---|---|
| M0 | Python asyncio scheduling simulation | 11 tests passed and 60 measured simulated trials rerun |
| M1 | Rust/Tokio scheduler and dry-run gate | Source and 17 tests authored; compilation pending |
| Controlled pixel lab | JS + Canvas 2D + Web Worker; Node canvas and worker_threads harness | 16 tests passed and 60 measured zero-delay trials plus 6 stress trials |
| Native desktop/audio/general-purpose model | Planned or adapter-only | Not verified; not a complete challenge solution |

M1's OS-independent scheduler is preserved. The pixel lab is a separate executable proof of the scheduler contract, not a Rust binding. This submission candidate contains only the controlled lab and dry-run scheduler; the separate native UI is not part of this review.

## 2. Data flow (implemented controlled lab)

```
                 start / emergency stop
                          |
                 +--------v---------+
  actual canvas  | observation loop | 33 ms target cadence
  RGBA pixels --->| latest frame [1] | {sequence, revision, captured_at}
                 +--------+---------+
                          |
  typed intent ---------->|  generation + accepted_at
  optional speech final ->|  parser: click/press/select red/green/blue
  partial speech -------->  display only; speech-start can interrupt
                          |
                 +--------v---------+
                 | single worker    | one in-flight inference
                 | color classifier | transferred RGBA copy
                 +--------+---------+
                          | complete detection {target, x, y}
                 +--------v---------+
                 | synchronous gate | active / current generation /
                 |                  | revision / age / target / hit-test
                 +--------+---------+
                          |
                 +--------v---------+
                 | scene.apply()    | increase a controlled counter
                 | verify increment | commit event + duration
                 +------------------+
```

**Observation.** `Scene.capture()` returns the actual 480×180 pixel buffer of
the local test canvas and the fixture-controlled layout revision. `Runtime`
keeps one latest frame and counts overwrites of unconsumed frames. Raw sequence
and semantic layout revision are independent. A layout revision increments on
drawing/rearranging/hiding controls; it is not inferred from arbitrary pixels.
Capture uses a timer (33 ms target), not OS screen streaming. Each frame
stores 345,600 raw RGBA bytes; the worker receives a transferred copy of a selected
frame. This is a bounded descriptor/queue design, not a measured process RSS
bound.

**Intent.** Strict finite grammar parses final typed instructions, returning a
known color or rejecting the input. The optional browser SpeechRecognition
adapter presents interim transcripts without dispatching them and invalidates
old work at speech start. Only a final recognized phrase enters the parser.
Browser API availability, permission, service behavior, and real audio latency
have not been verified. This adapter is opt-in and may use a browser vendor
speech service; no browser audio is activated by the harness.

**Inference.** `model.js` trains three color centroids from small hand-specified
RGB example sets. The classifier samples every third row/column of the actual
frame, chooses nearest centroid with distance cutoff, and rejects missing or
non-compact regions. It returns the detected region centroid in pixel coordinates.
This is real, limited supervised color classification, not a large multimodal
or language model. It does not read DOM IDs or fixture coordinates. The
inference worker posts a complete detection (no streamed partial commands).
No fake model delay is inserted in normal runs. A configurable artificial delay
creates reproducible stress conditions.

**Cancellation and freshness.** New intent generations supersede previous
work; the session can invalidate pending work without creating a command.
Moving controls invalidates a job when a new revision is observed. The local
worker is terminated and replaced on cancellation/timeout, keeping one current
worker reference rather than a queue of requests. The old OS thread may take
time to tear down. A commit re-checks current revision even if no observation
tick has happened. Same-revision frame refreshes do not cancel an in-flight
job. Rejected, expired or cancelled intents do not automatically execute again;
the operator may issue a fresh instruction.

**Commit and action.** A complete result is accepted only in an active
session, for the current generation, within the configured frame age, and
with a matching target. The trusted scene revalidates the revision and
coordinates via a hit-test. `scene.apply()` increments the target counter
and checks its increment. The committed generation prevents repeat dispatch;
obsolete worker replies are discarded. This is one synchronous JS event-loop
turn. This guarantee does not extend to desktop applications or remote actions.

**Telemetry.** Observed/overwritten frames, inference starts, commits,
rejections and cancellations are countable. The runtime retains at most 32
recent events, with per-event latency and actual classification duration for
successful events. The UI retains at most 32 displayed rows. Node harness
records full raw trial data in a separate file. Stop clears observer, cancels
work, releases frame/intent and instructs the app to abort optional speech.

## 3. Preserved M1 Rust implementation

`crates/wisp-agent/src/lib.rs` defines Frame, Intent, Snapshot, Command,
Agent/Config, Model and Event. A mutex protects a single latest metadata
frame and intent; Tokio watch coalesces changes. One worker uses
`tokio::select!` for inference, timeout and updates. It drops the local future
when generation/revision changes. The commit gate validates age, timestamp,
generation, revision, target and duplicate state within the mutex; no OS action
is dispatched. Bounded mpsc telemetry uses try_send so overflow cannot block
the worker. Stop is terminal. The mock model uses a known fake delay.

M1 has not been compiled in this environment. `ARCHITECTURE-M1.md` contains
the original detailed design. M0 remains a separate sequential/concurrent
simulation, using a fake 80 ms model await.

## 4. Trade-offs and remaining engineering

- **Latency vs freshness:** use warm latest-value observations; discard old
  ones. Long-tail inference may expire; return a rejection rather than clicking
  a stale target. A warm stream costs resources even while idle.
- **Semantics vs pixels:** the controlled fixture supplies authoritative revision
  and hit testing. A native adapter would need capture-window identity, visual
  change detection, accessibility information and last-moment revalidation.
- **Inference flexibility:** replace the demonstration classifier with a
  measured real model (e.g., local or explicitly configured multimodal service).
  Persist connections and validate complete structured commands; remote work
  cancellation is not guaranteed by dropping a future.
- **Audio:** use separately consented, instrumented streaming STT (speech-to-text),
  track utterance identity, measure end of speech to verified action and reject
  low-confidence or ambiguous transcripts. Real microphone testing is outstanding.
- **Action safety:** any native execution must use an allowlisted test window,
  permission checks, visible session state, explicit confirmation for
  consequential actions, and post-action verification. No external actions are
  present here.
- **Benchmarking:** report capture/model/action phases, failures, p50/p95, CPU/RSS,
  network cost, warm/cold conditions, real voice timing and actual task accuracy.
  See BENCHMARKS.md for current measured scope and limitations.

## Challenge reference

Original challenge post (recovered from prior project notes):
https://x.com/seventy7dot2/status/2135442679396020653

Related Scogo challenge repost: https://in.linkedin.com/in/alpesh-agrawal-86bb7880
