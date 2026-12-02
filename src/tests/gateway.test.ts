import test from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { createShipmentsApp } from '../api/server.js';
import { createTariffDependencyStub } from '../gateway/dependency-stub.js';
import { createApiGateway } from '../gateway/gateway.js';

async function setupEnv(rateLimitMax = 100) {
  const apiServer = createShipmentsApp();
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
  const apiPort = (apiServer.address() as AddressInfo).port;
  const apiBaseUrl = `http://127.0.0.1:${apiPort}`;

  const stub = createTariffDependencyStub({ delayMs: 0, failCountRemaining: 0 });
  const dependencyBaseUrl = await stub.start();

  const gw = createApiGateway({
    apiBaseUrl,
    dependencyBaseUrl,
    rateLimitMax,
    rateLimitWindowMs: 1000,
    resilienceConfig: {
      attemptTimeoutMs: 120,
      deadlineMs: 450,
      maxAttempts: 3,
      baseBackoffMs: 25,
      maxJitterMs: 10,
      failureThreshold: 3,
      openTimeoutMs: 200,
    },
  });
  const gatewayUrl = await gw.start();

  const cleanup = async () => {
    gw.server.close();
    stub.server.close();
    apiServer.close();
  };

  return { gatewayUrl, stub, gw, cleanup };
}

test('1. Нормальна відповідь через Gateway з прокиданням x-request-id', async () => {
  const { gatewayUrl, stub, cleanup } = await setupEnv();
  try {
    const res = await fetch(`${gatewayUrl}/tariff-quote`, {
      headers: { 'x-request-id': 'req-norm-1' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-request-id'), 'req-norm-1');
    assert.equal(stub.state.callCount, 1);
    assert.ok(stub.state.seenRequestIds.includes('req-norm-1'));
  } finally {
    await cleanup();
  }
});

test('2. Зависання залежності в межах deadline (80ms затримка, 120ms таймаут)', async () => {
  const { gatewayUrl, stub, cleanup } = await setupEnv();
  try {
    stub.state.delayMs = 80;
    const t0 = performance.now();
    const res = await fetch(`${gatewayUrl}/tariff-quote`, {
      headers: { 'x-request-id': 'req-slow-ok' },
    });
    const elapsed = performance.now() - t0;

    assert.equal(res.status, 200);
    assert.ok(elapsed < 450);
    assert.equal(stub.state.callCount, 1);
  } finally {
    await cleanup();
  }
});

test('3. Тимчасова помилка 503 з успішним повтором та прокиданням request_id', async () => {
  const { gatewayUrl, stub, cleanup } = await setupEnv();
  try {
    stub.state.failCountRemaining = 1;
    const res = await fetch(`${gatewayUrl}/tariff-quote`, {
      headers: { 'x-request-id': 'req-retry-ok' },
    });
    assert.equal(res.status, 200);
    assert.equal(stub.state.callCount, 2);
    assert.deepEqual(stub.state.seenRequestIds, ['req-retry-ok', 'req-retry-ok']);
  } finally {
    await cleanup();
  }
});

test('4. Відкриття Circuit Breaker після 3 відмов, fail-fast без викликів залежності та перехід через HALF_OPEN', async () => {
  const { gatewayUrl, stub, gw, cleanup } = await setupEnv();
  try {
    stub.state.failCountRemaining = 10;
    stub.state.statusCodeOnFail = 503;

    // Перший запит робить до 3 невдалих спроб і відкриває breaker
    await fetch(`${gatewayUrl}/tariff-quote`);
    assert.equal(gw.breaker.getState(), 'OPEN');
    const callsAfterOpen = stub.state.callCount;

    // У стані OPEN запити відхиляються швидко без звернення до залежності
    const fastFailRes = await fetch(`${gatewayUrl}/tariff-quote`);
    assert.equal(fastFailRes.status, 503);
    assert.equal(stub.state.callCount, callsAfterOpen);

    // Чекаємо на перехід у HALF_OPEN та відновлюємо залежність
    stub.state.failCountRemaining = 0;
    await new Promise((r) => setTimeout(r, 220));
    const recoveredRes = await fetch(`${gatewayUrl}/tariff-quote`);
    assert.equal(recoveredRes.status, 200);
    assert.equal(gw.breaker.getState(), 'CLOSED');
  } finally {
    await cleanup();
  }
});

test('5. Перевищення rate limit повертає 429 Too Many Requests', async () => {
  const { gatewayUrl, cleanup } = await setupEnv(2);
  try {
    const r1 = await fetch(`${gatewayUrl}/tariff-quote`, { headers: { 'x-client-id': 'client-a' } });
    const r2 = await fetch(`${gatewayUrl}/tariff-quote`, { headers: { 'x-client-id': 'client-a' } });
    const r3 = await fetch(`${gatewayUrl}/tariff-quote`, { headers: { 'x-client-id': 'client-a' } });

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 429);
  } finally {
    await cleanup();
  }
});

test('6. Операція зміни стану (POST /shipments) не повторюється автоматично при збої залежності', async () => {
  const { gatewayUrl, stub, cleanup } = await setupEnv();
  try {
    stub.state.failCountRemaining = 5;
    const createRes = await fetch(`${gatewayUrl}/shipments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'shp-gw-06',
        senderId: 'user-alice',
        recipientName: 'Олег Ткач',
        lockerId: 'locker-01',
        cellSize: 'M',
        weightGrams: 1500,
      }),
    });
    assert.equal(createRes.status, 201);
    assert.equal(stub.state.callCount, 0);
  } finally {
    await cleanup();
  }
});
