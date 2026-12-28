"""Offline integration tests and measured browser benchmark.

Requires playwright and a local Chromium binary. Browser runs against a
temporary loopback server; no microphone, network service, or desktop capture.
"""
import argparse
import functools
import http.server
import json
import os
import platform
import shutil
import statistics
import math
import threading
import unittest
from pathlib import Path
from playwright.sync_api import sync_playwright

HERE=Path(__file__).resolve().parent

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

def context():
    server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(QuietHandler,directory=str(HERE)))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    return server

class BrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server=context()
        cls.p=sync_playwright().start()
        binary=os.environ.get("CHROMIUM") or shutil.which("chromium") or shutil.which("google-chrome")
        cls.browser=cls.p.chromium.launch(executable_path=binary,headless=True,args=["--disable-dev-shm-usage"])
        cls.url=f"http://127.0.0.1:{cls.server.server_port}/"
    @classmethod
    def tearDownClass(cls):
        cls.browser.close();cls.p.stop();cls.server.shutdown();cls.server.server_close()
    def setUp(self):
        self.page=self.browser.new_page(viewport={"width":1280,"height":900})
        self.errors=[]
        self.page.on("pageerror",lambda e:self.errors.append(str(e)))
        self.page.goto(self.url);self.page.wait_for_selector("#counts .metric")
    def tearDown(self):
        self.page.close()
        self.assertEqual(self.errors,[])
    def launch(self,delay=0):
        self.page.locator("#delay").fill(str(delay))
        self.page.locator("#start").click()
    def send(self,text):
        self.page.locator("#text").fill(text);self.page.locator("#send").click()
    def event(self,text):
        self.page.locator("#events li").filter(has_text=text).first.wait_for(timeout=4000)
    def count(self,color):
        return int(self.page.locator("#counts .metric").filter(has_text=color).locator("b").inner_text())
    def test_color_actions_and_no_duplicate(self):
        self.launch()
        for color in ["red","green","blue"]:
            self.send("click the "+color+" button")
            self.event(color+" — committed")
            self.assertEqual(self.count(color),1)
        self.page.wait_for_timeout(250)
        self.assertEqual([self.count(c) for c in ["red","green","blue"]],[1,1,1])
    def test_moves_target_and_locates_new_pixels(self):
        self.page.locator("#shuffle").click()
        self.launch();self.send("press blue");self.event("blue — committed")
        self.assertEqual(self.count("blue"),1)
    def test_invalid_phrase_fails_closed(self):
        self.launch();self.send("open a terminal");self.event("invalid_intent")
        self.assertEqual(self.count("red"),0)
    def test_hidden_control_rejected(self):
        self.page.locator("#hide").click();self.launch();self.send("click red");self.event("no_valid_target")
        self.assertEqual(self.count("red"),0)
    def test_revision_change_cancels(self):
        self.launch(500);self.send("click red");self.page.locator("#shuffle").click()
        self.event("stale_ui");self.page.wait_for_timeout(600);self.assertEqual(self.count("red"),0)
        self.send("click red");self.event("red — committed");self.assertEqual(self.count("red"),1)
    def test_new_intent_supersedes_old(self):
        self.launch(400);self.send("click red");self.send("click green")
        self.event("red — superseded");self.event("green — committed")
        self.assertEqual(self.count("red"),0);self.assertEqual(self.count("green"),1)
    def test_stop_cancels_and_disallows_more_input(self):
        self.launch(500);self.send("click red");self.page.locator("#stop").click()
        self.event("red — stopped");self.page.wait_for_timeout(650)
        self.assertEqual(self.count("red"),0);self.assertTrue(self.page.locator("#send").is_disabled())
    def test_latest_mailbox_overwrites_during_slow_inference(self):
        self.launch(500);self.send("click green");self.event("green — committed")
        metric=self.page.locator("#metrics .metric").filter(has_text="overwritten").locator("b")
        self.assertGreater(int(metric.inner_text()),0)
    def test_forged_location_rejected_at_commit(self):
        result=self.page.evaluate("""async ()=>{
          const {Runtime}=await import('./runtime.js');const {Scene}=await import('./scene.js');
          const s=new Scene(document.createElement('canvas'));let event;
          // Canvas dimensions must match the fixture.
          s.canvas.width=480;s.canvas.height=180;s.draw();
          const r=new Runtime({capture:()=>s.capture(),hit:(x,y)=>s.hit(x,y),apply:(x,y,t)=>s.apply(x,y,t),
            makeWorker:()=>({postMessage(){},terminate(){}}),onEvent:e=>event=e});
          r.start({warm:false});r.observe();r.instruct('click red');
          r.receive({id:1,detection:{target:'red',x:230,y:90},modelMs:0});
          r.stop();return {event,counts:s.counts};
        }""")
        self.assertEqual(result["event"]["status"],"invalid_target")
        self.assertEqual(result["counts"]["red"],0)
    def test_expired_response_rejected(self):
        result=self.page.evaluate("""async ()=>{
          const {Runtime}=await import('./runtime.js');const {Scene}=await import('./scene.js');
          const c=document.createElement('canvas');c.width=480;c.height=180;const s=new Scene(c);let event;
          const r=new Runtime({capture:()=>s.capture(),hit:(x,y)=>s.hit(x,y),apply:(x,y,t)=>s.apply(x,y,t),
            delay:100,maxAge:20,onEvent:e=>event=e});
          r.start({warm:false});await r.ready;r.observe();r.instruct('click red');
          await new Promise(res=>setTimeout(res,200));r.stop();return {event,counts:s.counts};
        }""")
        self.assertEqual(result["event"]["status"],"expired");self.assertEqual(result["counts"]["red"],0)
    def test_interruption_invalidation_without_new_intent(self):
        result=self.page.evaluate("""async ()=>{
          const {Runtime}=await import('./runtime.js');const {Scene}=await import('./scene.js');
          const c=document.createElement('canvas');c.width=480;c.height=180;const s=new Scene(c);let event;
          const r=new Runtime({capture:()=>s.capture(),hit:(x,y)=>s.hit(x,y),apply:(x,y,t)=>s.apply(x,y,t),
            delay:200,onEvent:e=>event=e});r.start();await r.ready;r.instruct('click blue');
          r.invalidate('interrupted');await new Promise(res=>setTimeout(res,300));r.stop();return {event,counts:s.counts};
        }""")
        self.assertEqual(result["event"]["status"],"interrupted");self.assertEqual(result["counts"]["blue"],0)

def percentile(xs,p):
    return sorted(xs)[math.ceil(len(xs)*p)-1] if xs else None

def summarize(rows):
    ok=[r for r in rows if r["status"]=="committed" and r["verified"]]
    times=[r["latencyMs"] for r in ok]
    model=[r["modelMs"] for r in ok]
    return {"trials":len(rows),"verified_commits":len(ok),"failed":len(rows)-len(ok),
            "p50_ms":round(statistics.median(times),3) if times else None,
            "p95_ms":round(percentile(times,.95),3) if times else None,
            "p50_classifier_ms":round(statistics.median(model),3) if model else None,
            "p95_classifier_ms":round(percentile(model,.95),3) if model else None,
            "frames_observed":sum(r["metrics"]["observed"] for r in rows),
            "frames_overwritten":sum(r["metrics"]["overwritten"] for r in rows)}

def benchmark(output):
    server=context()
    with sync_playwright() as p:
        binary=os.environ.get("CHROMIUM") or shutil.which("chromium") or shutil.which("google-chrome")
        browser=p.chromium.launch(executable_path=binary,headless=True,args=["--disable-dev-shm-usage"])
        page=browser.new_page();page.goto(f"http://127.0.0.1:{server.server_port}/")
        results=page.evaluate("""async ()=>{
          const {Runtime}=await import('./runtime.js');const {Scene}=await import('./scene.js');
          const rows={cold:[],warm:[]};const sleep=ms=>new Promise(r=>setTimeout(r,ms));
          async function trial(warm,i){
            const c=document.createElement('canvas');c.width=480;c.height=180;const s=new Scene(c);
            for(let j=0;j<i%3;j++)s.shuffle();
            const target=['red','green','blue'][i%3];let resolve;
            const event=new Promise(r=>resolve=r);
            const rt=new Runtime({capture:()=>s.capture(),hit:(x,y)=>s.hit(x,y),apply:(x,y,t)=>s.apply(x,y,t),
              onEvent:resolve,period:33,delay:0});
            rt.start({warm});await Promise.race([rt.ready,sleep(3000).then(()=>{throw Error('worker not ready')})]);
            // Same readiness, same model, same fixture. Warm condition acquires
            // frames before the instruction. Cold condition waits one scheduled
            // 33 ms interval for the first frame after the instruction.
            if(warm)await sleep(35);
            rt.instruct('click '+target);
            if(!warm){await sleep(33);rt.observe();}
            const e=await Promise.race([event,sleep(3000).then(()=>{throw Error('trial timeout')})]);
            const metrics={...rt.metrics};rt.stop();
            return {...e,verified:s.counts[target]===1,metrics};
          }
          for(let i=0;i<3;i++){await trial(false,i);await trial(true,i);}
          for(let i=0;i<30;i++){if(i%2){rows.warm.push(await trial(true,i));rows.cold.push(await trial(false,i));}
            else {rows.cold.push(await trial(false,i));rows.warm.push(await trial(true,i));}}
          return rows;
        }""")
        report={"environment":platform.platform(),"python":platform.python_version(),"browser":browser.version,
                "fixture":"480x180 actual canvas RGBA pixels; local supervised color centroid classifier; verified in-app counter, typed commands",
                "capture_period_ms":33,"artificial_model_delay_ms":0,
                "latency_definition":"final typed instruction accepted to verified commit event (performance.now; includes worker messaging and gate); excludes speech, OS, network and worker startup",
                "warmup":"3 trials per mode excluded; each measured worker readiness awaited; worker classifier JIT cold per trial",
                "cold":summarize(results["cold"]),"warm":summarize(results["warm"]),"raw":results}
        browser.close()
    server.shutdown();server.server_close()
    Path(output).write_text(json.dumps(report,indent=2)+"\n")
    print(json.dumps({k:v for k,v in report.items() if k!="raw"},indent=2))
    assert report["cold"]["verified_commits"]==30 and report["warm"]["verified_commits"]==30

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--benchmark",metavar="OUTPUT")
    args=parser.parse_args()
    if args.benchmark:benchmark(args.benchmark)
    else:unittest.main(argv=[__file__],verbosity=2)
