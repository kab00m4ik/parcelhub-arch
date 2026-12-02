import { AddressInfo } from 'node:net';
import { createShipmentsApp } from '../api/server.js';
import { createTariffDependencyStub } from './dependency-stub.js';
import { createApiGateway } from './gateway.js';

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

async function runBench(): Promise<void> {
  const totalRequests = 30;
  const apiServer = createShipmentsApp();
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
  const apiUrl = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}`;

  // 1. Серія з 30 запитів ДО захисту (залежність зависає на 200 мс, таймауту/breaker немає)
  const stubBefore = createTariffDependencyStub({ delayMs: 200, failCountRemaining: 0 });
  const depBeforeUrl = await stubBefore.start();

  const durationsBefore: number[] = [];
  let okBefore = 0;
  let failBefore = 0;

  for (let i = 0; i < totalRequests; i += 1) {
    const t0 = performance.now();
    try {
      const res = await fetch(`${depBeforeUrl}/tariff-quote`);
      durationsBefore.push(performance.now() - t0);
      if (res.ok) okBefore += 1;
      else failBefore += 1;
    } catch {
      durationsBefore.push(performance.now() - t0);
      failBefore += 1;
    }
  }

  // 2. Серія з 30 запитів ПІСЛЯ захисту (через Gateway: timeout 120ms, deadline 450ms, breaker threshold 3)
  const stubAfter = createTariffDependencyStub({ delayMs: 200, failCountRemaining: 30, statusCodeOnFail: 503 });
  const depAfterUrl = await stubAfter.start();

  const gw = createApiGateway({
    apiBaseUrl: apiUrl,
    dependencyBaseUrl: depAfterUrl,
    rateLimitMax: 1000,
    rateLimitWindowMs: 1000,
    resilienceConfig: {
      attemptTimeoutMs: 120,
      deadlineMs: 450,
      maxAttempts: 3,
      baseBackoffMs: 20,
      maxJitterMs: 10,
      failureThreshold: 3,
      openTimeoutMs: 5000,
    },
  });
  const gwUrl = await gw.start();

  const durationsAfter: number[] = [];
  let okAfter = 0;
  let failAfter = 0;

  for (let i = 0; i < totalRequests; i += 1) {
    const t0 = performance.now();
    const res = await fetch(`${gwUrl}/tariff-quote`);
    durationsAfter.push(performance.now() - t0);
    if (res.ok) okAfter += 1;
    else failAfter += 1;
  }

  console.table([
    {
      Scenario: 'ДО захисту (повільна залежність 200ms)',
      Requests: totalRequests,
      Success: okBefore,
      Failed: failBefore,
      DependencyCalls: stubBefore.state.callCount,
      MedianMs: Number(median(durationsBefore).toFixed(2)),
      MaxMs: Number(Math.max(...durationsBefore).toFixed(2)),
    },
    {
      Scenario: 'ПІСЛЯ захисту (Gateway + Timeout + Circuit Breaker)',
      Requests: totalRequests,
      Success: okAfter,
      Failed: failAfter,
      DependencyCalls: stubAfter.state.callCount,
      MedianMs: Number(median(durationsAfter).toFixed(2)),
      MaxMs: Number(Math.max(...durationsAfter).toFixed(2)),
    },
  ]);

  gw.server.close();
  stubAfter.server.close();
  stubBefore.server.close();
  apiServer.close();
}

runBench();
