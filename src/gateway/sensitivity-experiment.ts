import { AddressInfo } from 'node:net';
import { createTariffDependencyStub } from './dependency-stub.js';
import { callDependencyWithResilience, CircuitBreaker, ResilienceConfig } from './resilience.js';

async function runSingleConfig(label: string, delayMs: number, cfg: ResilienceConfig) {
  const stub = createTariffDependencyStub({ delayMs, failCountRemaining: 0 });
  const depUrl = await stub.start();
  const breaker = new CircuitBreaker(cfg.failureThreshold, cfg.openTimeoutMs);

  let ok = 0;
  let fail = 0;
  const durations: number[] = [];

  for (let i = 0; i < 10; i += 1) {
    const t0 = performance.now();
    const res = await callDependencyWithResilience(depUrl, `exp-${i + 1}`, cfg, breaker);
    durations.push(performance.now() - t0);
    if (res.ok) ok += 1;
    else fail += 1;
  }

  stub.server.close();
  const avgMs = durations.reduce((acc, v) => acc + v, 0) / durations.length;
  return {
    Config: label,
    AttemptTimeoutMs: cfg.attemptTimeoutMs,
    DeadlineMs: cfg.deadlineMs,
    Success: ok,
    Failed: fail,
    AvgLatencyMs: Number(avgMs.toFixed(1)),
  };
}

async function main() {
  const delayMs = 160;
  const row120 = await runSingleConfig('ADR-0006 (timeout 120ms)', delayMs, {
    attemptTimeoutMs: 120,
    deadlineMs: 450,
    maxAttempts: 2,
    baseBackoffMs: 15,
    maxJitterMs: 5,
    failureThreshold: 5,
    openTimeoutMs: 500,
  });

  const row400 = await runSingleConfig('ADR-0008 (timeout 400ms)', delayMs, {
    attemptTimeoutMs: 400,
    deadlineMs: 600,
    maxAttempts: 2,
    baseBackoffMs: 15,
    maxJitterMs: 5,
    failureThreshold: 5,
    openTimeoutMs: 500,
  });

  console.log(`=== Експеримент чутливості attemptTimeoutMs при затримці залежності ${delayMs} мс ===`);
  console.table([row120, row400]);
}

main();
