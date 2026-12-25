import { setTimeout as delay } from 'node:timers/promises';
const args = process.argv.slice(2);
const webOnly = args.at(-1) === '--web-only';
if (webOnly) args.pop();
const [origin, sha, priorRevision] = args;
const revisionPattern = /^[0-9a-f]{40}$/;
const peer = origin === 'https://test.s3r.ch/_peer';
if (args.length > 3 || (webOnly && origin !== 'https://test.s3r.ch') || !(peer || ['https://test.s3r.ch', 'https://s3r.ch'].includes(origin)) || !revisionPattern.test(sha ?? '') ||
    (priorRevision !== undefined && (origin === 'https://s3r.ch' || priorRevision === sha || !revisionPattern.test(priorRevision)))) {
  throw Error('Fixed deployment origin and revision required');
}
async function connectGun() {
  const socket = new WebSocket('wss://test.s3r.ch/gun');
  try {
    return await new Promise(resolve => {
      let opened = false;
      const timeout = setTimeout(() => finish(false), 5000);
      function finish(connected) {
        clearTimeout(timeout);
        resolve(connected);
      }
      socket.addEventListener('open', () => {
        opened = true;
        socket.close(1000);
      }, { once: true });
      socket.addEventListener('close', event => finish(opened && event.wasClean), { once: true });
      socket.addEventListener('error', () => finish(false), { once: true });
    });
  } finally {
    if (socket.readyState !== WebSocket.CLOSED) socket.close();
  }
}
async function gunReady(status) {
  if (origin !== 'https://test.s3r.ch') return status === 'ok';
  if (status !== 'ok' && status !== 'external') return false;
  if (!await connectGun()) return false;
  return connectGun();
}
async function probe(path) {
  const response = await fetch(origin + path, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (response.status !== 200) throw Error('Not ready');
  return response;
}

const windowMs = 5 * 60 * 1000;
let deadline = Date.now() + windowMs;
let sawTarget = false;
let lastProbeSawPrior = false;
let observation = 'No successful version and availability responses';
let ready = false;
while (Date.now() < deadline) {
  try {
    const version = await (await probe(peer ? '/api/version' : '/version.json')).json();
    if (!sawTarget && version.revision === sha) {
      sawTarget = true;
      // Allow TEST dependencies to initialize after Azure switches to the new container.
      if (origin === 'https://test.s3r.ch') deadline = Date.now() + windowMs;
    }
    const health = peer ? await (await probe('/api/health')).json() : null;
    const available = peer ? health.status === 'ok' : (await probe('/feed')).headers.get('content-type')?.startsWith('text/html') === true;
    const gun = peer ? health.dependencies?.gun?.status : 'external';
    lastProbeSawPrior = (priorRevision !== undefined
      ? version.revision === priorRevision
      : available && version.revision !== sha && revisionPattern.test(version.revision ?? ''));
    observation = JSON.stringify({ revision: version.revision, available, gun });
    if (version.revision === sha && available && (webOnly || (!peer && origin === 'https://s3r.ch') || await gunReady(gun))) {
      ready = true;
      break;
    }
  } catch { /* Keep the last completed probe when either request fails. */ }
  await delay(3000);
}
if (ready) {
  console.log(`Verified ${origin} at ${sha}`);
} else {
  const message = `Deployment revision or serving checks did not pass: ${observation} (candidateObserved=${sawTarget})`;
  if (origin === 'https://s3r.ch' || sawTarget || !lastProbeSawPrior) throw Error(message);
  // TEST deployment can refresh once when App Service is still serving the previous revision.
  console.error(message);
  process.exitCode = 3;
}
