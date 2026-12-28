import asyncio
import unittest
from engine import State, Frame, Command, CLOCK, infer_latest

def frame(seq=1, rev=1, target="demo"):
    return Frame(seq, rev, CLOCK(), target)

class GateTests(unittest.TestCase):
    def setUp(self):
        self.s = State()
        self.s.observe(frame())
        self.i = self.s.instruct("demo")
        self.c = Command(self.i.generation, 1, "demo", CLOCK())
    def test_atomic_duplicate_gate(self):
        self.assertEqual(self.s.execute(self.c), "executed")
        self.assertEqual(self.s.execute(self.c), "duplicate")
    def test_superseded(self):
        self.s.instruct("other")
        self.assertEqual(self.s.execute(self.c), "superseded")
    def test_stale_ui(self):
        self.s.observe(frame(2,2))
        self.assertEqual(self.s.execute(self.c), "stale_ui")
    def test_new_frame_same_revision(self):
        self.s.observe(frame(2,1))
        self.assertEqual(self.s.execute(self.c), "executed")
    def test_expiry(self):
        c = Command(self.i.generation,1,"demo",CLOCK()-2)
        self.assertEqual(self.s.execute(c), "expired")
    def test_wrong_target(self):
        self.assertEqual(self.s.execute(Command(self.i.generation,1,"wrong",CLOCK())), "invalid_target")
    def test_stop(self):
        self.s.stop()
        self.assertEqual(self.s.execute(self.c), "disabled")
    def test_latest_only(self):
        for n in range(2,101):
            self.s.observe(frame(n))
        self.assertEqual(self.s.snapshot()[0].sequence,100)
        self.assertEqual(self.s.dropped_frames,99)
    def test_regression_frame_id(self):
        with self.assertRaises(ValueError): self.s.observe(frame())

class AsyncTests(unittest.IsolatedAsyncioTestCase):
    async def test_instruction_replacement_during_inference(self):
        s = State()
        s.observe(frame())
        s.instruct("demo")
        results=[]
        worker=asyncio.create_task(infer_latest(s,results,.04))
        await asyncio.sleep(.015)
        s.instruct("demo")
        await asyncio.sleep(.12)
        s.stop()
        await worker
        self.assertEqual([r[1] for r in results],["superseded","executed"])
        self.assertEqual(s.executed,{2})
    async def test_changed_ui_during_inference(self):
        s=State()
        s.observe(frame())
        s.instruct("demo")
        results=[]
        worker=asyncio.create_task(infer_latest(s,results,.04))
        await asyncio.sleep(.015)
        s.observe(frame(2,2))
        await asyncio.sleep(.12)
        s.stop()
        await worker
        self.assertEqual([r[1] for r in results],["stale_ui","executed"])

if __name__ == "__main__":
    unittest.main()
