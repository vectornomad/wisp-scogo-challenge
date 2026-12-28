// Bridge the exact browser worker module to Node worker_threads for a local
// reproducible harness. No browser UI or microphone is involved.
import {parentPort} from 'node:worker_threads';
globalThis.self={postMessage:m=>parentPort.postMessage(m)};
await import('./model-worker.js');
parentPort.on('message',data=>self.onmessage({data}));
