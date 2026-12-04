import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cpus, platform, release } from 'node:os';

const repo = fileURLToPath(new URL('../', import.meta.url));
const next = join(repo, 'bench', 'next');
const rust = join(repo, 'target', 'release', process.platform === 'win32' ? 'rib.exe' : 'rib');
const rounds = 5;
const concurrency = 8;
const total = 1200;
const warmup = 160;

if (!existsSync(rust) || !existsSync(join(next, '.next', 'BUILD_ID'))) {
  throw new Error('Build both fixtures first. See bench/README.md.');
}

const framework = {
  Ribbath: { program: rust, args: (port) => ['start', 'bench/native', '--listen', `127.0.0.1:${port}`], cwd: repo },
  'Next.js': {
    program: process.execPath,
    args: (port) => [join(next, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)],
    cwd: next,
  },
};

async function freePort() {
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function request(url, index) {
  const id = String(index % 41).padStart(3, '0');
  const response = await fetch(`${url}/item/${id}`, { headers: { 'accept-encoding': 'identity' }, signal: AbortSignal.timeout(10000) });
  if (!response.ok || response.headers.get('content-encoding')) throw new Error(`${url} returned an unexpected response (${response.status})`);
  return { id, body: await response.arrayBuffer() };
}

async function issueRequests(url, count) {
  const timings = new Float64Array(count);
  let nextIndex = 0;
  const started = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (let index = nextIndex++; index < count; index = nextIndex++) {
      const requestStarted = performance.now();
      await request(url, index);
      timings[index] = performance.now() - requestStarted;
    }
  }));
  return { requestsPerSecond: count * 1000 / (performance.now() - started), p95Ms: percentile(timings.sort(), .95) };
}

function percentile(sorted, fraction) {
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}

async function ready(url, child, output) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(output());
    try {
      const { id, body } = await request(url, 0);
      const html = new TextDecoder().decode(body);
      const main = html.match(/<main>[\s\S]*?<\/main>/)?.[0]?.replace(/<!--[\s\S]*?-->/g, '');
      const expected = `<main><h1>Item ${id}</h1><p>Overview of the requested entry.</p><ul><li>Group: Documentation</li><li>Region: Local</li><li>Status: Active</li><li>Owner: Platform</li><li>Visibility: Public</li></ul></main>`;
      if (main !== expected) throw new Error(`Fixture content differs at ${url}\n${main}`);
      return body.byteLength;
    } catch (error) {
      if (error.message.includes('Fixture content differs')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  throw new Error(`Server did not start: ${url}\n${output()}`);
}

async function run(name) {
  const port = await freePort();
  const config = framework[name];
  const child = spawn(config.program, config.args(port), { cwd: config.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { output = (output + chunk).slice(-5000); });
  const stopped = once(child, 'exit');
  const url = `http://127.0.0.1:${port}`;
  try {
    const responseBytes = await ready(url, child, () => output);
    await issueRequests(url, warmup);
    return { ...await issueRequests(url, total), responseBytes };
  } finally {
    child.kill();
    await stopped;
  }
}

const results = { Ribbath: [], 'Next.js': [] };
for (let round = 0; round < rounds; round++) {
  const order = round % 2 ? ['Next.js', 'Ribbath'] : ['Ribbath', 'Next.js'];
  for (const name of order) results[name].push(await run(name));
}

const summary = Object.fromEntries(Object.entries(results).map(([name, trials]) => [name, Object.fromEntries(
  Object.keys(trials[0]).map((field) => [field, Number(percentile(trials.map((trial) => trial[field]).sort((a, b) => a - b), .5).toFixed(2))]),
)]));
console.log(JSON.stringify({
  host: { os: `${platform()} ${release()}`, cpu: cpus()[0]?.model, node: process.version, executable: basename(rust) },
  rounds, concurrency, warmup, measuredPerRound: total, summary, trials: results,
}, null, 2));
