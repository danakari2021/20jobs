#!/usr/bin/env node
/**
 * Single dev entry point: runs the API (with restart-on-change) and the Vite
 * dev server together, so one container serves the whole app on port 3000.
 */
import { spawn } from 'node:child_process';

const children = [];

function run(label, command, args, extraEnv = {}) {
  const child = spawn(command, args, {
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
    shell: false,
  });
  child.on('exit', (code, signal) => {
    console.log(`[dev] ${label} exited (code=${code} signal=${signal})`);
    shutdown(code ?? 1);
  });
  children.push(child);
  return child;
}

let stopping = false;
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  setTimeout(() => process.exit(code), 300);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

run('api', 'npx', ['tsx', 'watch', '--clear-screen=false', 'server/index.ts']);
run('web', 'npx', ['vite', '--host', '0.0.0.0', '--port', '3000']);
