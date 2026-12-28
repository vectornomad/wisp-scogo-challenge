"""Same fake inference and one new intent per trial. Stable synthetic screen."""
import asyncio
import json
import statistics
import math
import platform
from engine import State, Frame, CLOCK, recognize, infer_latest

CAPTURE = .033
MODEL = .080
TRIALS = 30

async def sequential():
    s=State()
    i=s.instruct("demo")
    await asyncio.sleep(CAPTURE)
    s.observe(Frame(1,1,CLOCK(),"demo"))
    cmd=await recognize(s.frame,i,MODEL)
    status=s.execute(cmd)
    return (CLOCK()-i.submitted_at)*1000,status,0

async def concurrent():
    s=State()
    # Warm capture stream, already running when the user speaks.
    s.observe(Frame(1,1,CLOCK(),"demo"))
    async def observe():
        seq=1
        while s.enabled:
            await asyncio.sleep(CAPTURE)
            if not s.enabled: break
            seq+=1
            s.observe(Frame(seq,1,CLOCK(),"demo"))
    observer=asyncio.create_task(observe())
    results=[]
    worker=asyncio.create_task(infer_latest(s,results,MODEL))
    s.instruct("demo")
    while not results:
        await asyncio.sleep(.001)
    s.stop()
    await asyncio.gather(observer,worker)
    return results[0][2],results[0][1],s.dropped_frames

def summary(rows):
    times=sorted(r[0] for r in rows if r[1]=="executed")
    return dict(successes=len(times), trials=len(rows),
                p50_ms=round(statistics.median(times),3),
                p95_ms=round(times[math.ceil(.95*len(times))-1],3),
                overwritten_unconsumed_frames=sum(r[2] for r in rows))

async def main():
    seq=[]; con=[]
    for _ in range(TRIALS):
        seq.append(await sequential())
        con.append(await concurrent())
    print(json.dumps(dict(environment=platform.platform(),python=platform.python_version(),
        model="simulated fixed 80 ms await",capture_period_ms=33,
        sequential=summary(seq), concurrent=summary(con),
        raw_sequential=seq,raw_concurrent=con),indent=2))

if __name__=="__main__": asyncio.run(main())
