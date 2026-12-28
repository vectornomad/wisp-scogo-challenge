# Wisp — controlled agent lab

**Taylor Denmark | Scogo AI Internship Challenge | December 2026**

This review candidate is an explicitly scoped proof of concept: typed instructions, a controlled pixel scene, a local classifier worker, a latest-frame mailbox, a validated commit gate, and in-app counters. The independent Rust/Tokio checkpoint is a dry-run scheduler. This is not a complete native, voice-driven, arbitrary desktop agent. The unrelated native UI is not included in this source snapshot.

## Reproduce the verified work

From the extracted source directory, using Python 3 and Node.js (the fresh run uses v24.24.0):

```sh
python3 -m unittest discover -s experiments/agent_lab -v
cd experiments/browser_lab
npm ci
npm test
node benchmark.mjs pixel-benchmark-local.json
node record-walkthrough.mjs walkthrough-output
cd ../..
```

The December 27 test run passed all 11 Python and 16 Node tests. The Node benchmark verified 30/30 commands in both normal configurations and 6/6 artificial-stress commands. See the separately dated results in BENCHMARKS.md and raw evidence.

## Optional browser UI

```sh
cd experiments/browser_lab
python3 -m http.server 8765 --bind 127.0.0.1
```

Open http://127.0.0.1:8765 in a modern browser. Start a session and type `click green` or `press blue`; only the fixture counter should change. Rearrange controls and issue another instruction. Stop when finished. The UI and optional microphone path **were not verified** in the current environment; use typed commands and the verified Node walkthrough as evidence. The optional speech adapter may involve a browser provider and is not required; no external service is needed for the typed harness.

## Rust dry-run scheduler

The archived crate has no native capture, audio, networking or OS action dispatch. With Rust installed, run `cargo test -p wisp-agent` and `cargo run -p wisp-agent --example dry_run`. Compilation and the 17 defined tests remain unverified.

## Results and boundaries

- [Architecture](ARCHITECTURE.md)
- [Benchmarks and limitations](BENCHMARKS.md)
- Raw evidence in `evidence/` (December 23 original and December 27 rerun).
- The video uses actual fixture snapshots and event records, not a native screen recording. This lab must not be portrayed as full challenge coverage.

No license or publication decision is implied by this review archive.
