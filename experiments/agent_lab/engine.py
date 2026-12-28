"""Local-only async scheduling reference. No screen, microphone or OS access."""
from dataclasses import dataclass
import asyncio
import time

CLOCK = time.perf_counter

@dataclass(frozen=True)
class Frame:
    sequence: int
    revision: int  # semantic UI revision, not raw frame sequence
    observed_at: float
    target: str

@dataclass(frozen=True)
class Intent:
    generation: int
    target: str
    submitted_at: float

@dataclass(frozen=True)
class Command:
    generation: int
    revision: int
    target: str
    frame_at: float

class State:
    def __init__(self):
        self.frame = None
        self.intent = None
        self.changed = asyncio.Event()
        self.dropped_frames = 0
        self.last_consumed = 0
        self.executed = set()
        self.enabled = True

    def observe(self, frame):
        if self.frame is not None:
            if frame.sequence <= self.frame.sequence:
                raise ValueError("frame sequence must increase")
            if self.frame.sequence > self.last_consumed:
                self.dropped_frames += 1
        self.frame = frame
        self.changed.set()

    def instruct(self, target):
        generation = 1 if self.intent is None else self.intent.generation + 1
        self.intent = Intent(generation, target, CLOCK())
        self.changed.set()
        return self.intent

    def snapshot(self):
        if self.frame is None or self.intent is None:
            return None
        self.last_consumed = self.frame.sequence
        return self.frame, self.intent

    def stop(self):
        self.enabled = False
        self.changed.set()

    def execute(self, cmd, max_age=1.0):
        """Validate and commit a simulated action in a single event-loop turn."""
        if not self.enabled:
            return "disabled"
        if self.intent is None or cmd.generation != self.intent.generation:
            return "superseded"
        if self.frame is None or cmd.revision != self.frame.revision:
            return "stale_ui"
        if CLOCK() - cmd.frame_at > max_age:
            return "expired"
        if cmd.target != self.intent.target or cmd.target != self.frame.target:
            return "invalid_target"
        if cmd.generation in self.executed:
            return "duplicate"
        self.executed.add(cmd.generation)
        return "executed"

async def recognize(frame, intent, delay=.08):
    """Deterministic fake model; delay is identical in both benchmark modes."""
    await asyncio.sleep(delay)
    return Command(intent.generation, frame.revision, intent.target, frame.observed_at)

async def infer_latest(state, results, delay=.08):
    """One in-flight inference, retry only on distinct UI revision/intent."""
    previous = None
    while state.enabled:
        await state.changed.wait()
        state.changed.clear()
        snapshot = state.snapshot()
        if snapshot is None:
            continue
        frame, intent = snapshot
        key = (frame.revision, intent.generation)
        if key == previous or intent.generation in state.executed:
            continue
        previous = key
        cmd = await recognize(frame, intent, delay)
        outcome = state.execute(cmd)
        results.append((intent.generation, outcome, (CLOCK()-intent.submitted_at)*1000))
