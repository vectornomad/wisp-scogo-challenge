# Wisp Benchmarks — Measured Results

Taylor Denmark | December 23, 2026

All numbers below are measured in the indicated harnesses. There are **no
measured voice-to-native-desktop actions, real general-purpose model latency,
or Rust/Tokio timing results**. The controlled pixel lab is not a substitute
for validating the full computer-use challenge.

## 1. Controlled pixel-agent experiment (new)

**Environment:** Linux 6.18.64 x86_64; Node v24.24.0;
@napi-rs/canvas 0.1.100; AMD EPYC 9V74, 9 logical CPUs visible.
The Node canvas implementation rasterizes a 480×180 fixture; the same local
color classifier, Runtime and Scene implementation used by the browser demo
are exercised with worker_threads. Three color targets vary in position.
The command is typed and final, not spoken. Successful action means a verified
increment of the correct test-window counter.

Both modes use the same classifier, fixture and gate, with no injected model
delay. Cold sequential begins capture only after the final instruction and a
33 ms scheduled capture interval; warm concurrent samples independently at
33 ms before and during inference. A worker-ready signal is awaited in both
conditions (startup excluded); the classifier is fresh per trial. Each mode has
three excluded warmup trials and 30 measured trials, alternating mode order.
p50 is the median, p95 the nearest-rank 95th percentile. Latency is from final
intent acceptance through the verified commit event (performance.now()).
Classifier time measures actual local classification in the worker.

| Metric | Cold sequential | Warm concurrent |
|---|---:|---:|
| Verified commits | 30/30 | 30/30 |
| Failed trials | 0 | 0 |
| p50 instruction-to-commit | 47.715 ms | 12.501 ms |
| p95 instruction-to-commit | 59.590 ms | 26.989 ms |
| p50 classifier compute | 8.997 ms | 9.653 ms |
| p95 classifier compute | 16.952 ms | 21.801 ms |
| Observed frames | 30 | 210 |
| Overwritten unconsumed frames | 0 | 165 |

Median reduction: **73.8%** (35.214 ms absolute). This primarily reflects
eliminating the scheduled wait for the first capture, not speeding up the
classifier. In a sequential application where a screenshot can be read
immediately, this advantage could be substantially smaller. Capture overhead
and concurrent idle resource costs were not separately profiled. The measured
workload is tiny and constrained; 30 successful trials per condition do not
establish general action accuracy or production reliability.

### Backpressure stress (separate)

Six warm trials with a deliberately injected 500 ms delay before actual
classification to emulate a slow inference adapter. No such delay is included
in the normal benchmark.

| Metric | Warm + artificial 500 ms delay |
|---|---:|
| Verified commits | 6/6 |
| Failed trials | 0 |
| p50 instruction-to-commit | 515.862 ms |
| p95 instruction-to-commit | 591.637 ms |
| p50 classifier compute | 12.049 ms |
| Observed frames | 137 |
| Overwritten unconsumed frames | 125 |

The mailbox retained only one latest frame, and each completed action was
verified. The raw overwrite count is a design outcome, not a measurement of
actual video frame loss. The stress delay is artificial, not real model time.

Evidence: `evidence/pixel-benchmark.json` (raw samples, conditions and environment);
`evidence/pixel-benchmark-summary.txt`. Reproduce:

```sh
cd experiments/browser_lab
npm install
npm test
node benchmark.mjs pixel-benchmark-local.json
```

## 2. M0 asyncio simulation (rerun, not AI or OS automation)

Python 3.12.16, Linux 6.18.64 x86_64. Fixed 80 ms fake model await, 33 ms
fake capture schedule, stable synthetic screen. Sequential waits for capture;
concurrent has a warm observation. Thirty alternating trials per mode;
in-memory simulated commits only.

| Metric | Sequential | Concurrent |
|---|---:|---:|
| Successful simulated commands | 30/30 | 30/30 |
| p50 instruction-to-commit | 113.771 ms | 80.755 ms |
| p95 instruction-to-commit | 117.468 ms | 83.483 ms |
| Overwritten unconsumed frames | 0 | 30 |

Median reduction: **29.0%**. No actual model, pixels, audio or OS actions.
The original M0 results (113.748 vs 80.705 ms median) remain in
`evidence/m0-original.json`; the current rerun is `evidence/m0-rerun.json`.
Reproduce with `python3 experiments/agent_lab/benchmark.py`.

## 3. Regression results and remaining verification

| Suite | Actual run | Status |
|---|---|---|
| Python asyncio tests | 11 | 11 passed |
| Node pixel harness tests | 16 | 16 passed |
| Browser Playwright integration | 0 | Browser launch failed: executable missing |
| Rust/Tokio M1 unit and integration tests | 0 | 17 defined; Cargo/rustc unavailable |
| Native desktop and microphone | 0 | Not exercised |

Node tests verify real pixel detection/rearrangement, all three counter actions,
finite grammar rejection, hidden control, revision cancellation, superseded
intent, stop, overwrite behavior, forged coordinates, final gate freshness,
expired results, interruption, timeout and replay protection. Python tests
cover the M0 simulation. Logs: `evidence/node-tests.txt`,
`evidence/m0-tests.txt`; see `evidence/verification-notes.txt`.

## 4. What remains to meet the full challenge

Re-run tests on the candidate's Mac, smoke-test actual Chrome UI and optional
speech, and verify Rust via Cargo. Measure real screen capture, streaming STT,
a general-purpose multimodal model, allowlisted native actions and verification.
Use identical device/model/task conditions, include ambiguous/moving/occluded
targets and interruptions, count failed/stale attempts, report p50/p95 and
resource use including CPU/RSS and capture cost. Record end-of-utterance to
verified native action completion. No general sub-second claim until these
steps actually pass.


## 5. Independent rerun — December 27, 2026 (new environment)

This is a separate run of the same existing Node harness, not a replacement of the December 23 results. Python simulation: 11/11 passed. Node pixel harness: 16/16 passed. Browser integration: no assertions executed because the Chromium wrapper lacked its binary (the subsequent official browser download returned HTTP 403). Rust compilation not executed (no Cargo/rustc available).

Environment: Linux 6.18.64 x86-64, Node v24.24.0, @napi-rs/canvas 0.1.100, Intel Xeon Platinum 8573C, 9 logical CPUs visible.

| Mode | Verified commits | p50 (ms) | p95 (ms) |
|---|---:|---:|---:|
| Sequential, first frame after instruction | 30/30 | 38.595 | 42.504 |
| Concurrent, ready observation | 30/30 | 5.342 | 10.393 |
| Concurrent, artificial 500 ms stress | 6/6 | 505.832 | 511.257 |

Both normal modes await worker readiness; startup is excluded. Their observation readiness differs: the sequential condition includes an intentional 33 ms first-frame schedule; the concurrent condition already has observations. The comparison measures these configurations and is not a claim of a concurrency-only or general AI speedup. Neither run measures native screen, live voice, general-purpose model or OS action latency.

Raw rerun evidence and logs are in evidence/rerun-2026-12-27/. The walkthrough is a captioned sequence of genuine Node canvas snapshots and emitted event records, not continuous native screen recording. Reproduce with: node record-walkthrough.mjs walkthrough-output (from experiments/browser_lab after npm ci).
