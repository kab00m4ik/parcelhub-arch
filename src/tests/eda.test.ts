import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RabbitEdaClient } from '../eda/broker.js';
import { ShipmentDeliveredEvent } from '../eda/event-schema.js';
import { EdapSqliteStore } from '../eda/sqlite-store.js';

function createTempDbPath(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parcelhub-eda-'));
  return path.join(dir, `${name}.sqlite`);
}

function makeEvent(eventId: string, shipmentId: string): ShipmentDeliveredEvent {
  return {
    event_id: eventId,
    event_type: 'ShipmentDelivered',
    schema_version: 1,
    occurred_at: '2026-12-02T10:00:00.000Z',
    aggregate_id: shipmentId,
    payload: {
      shipmentId,
      senderId: 'user-alice',
      lockerId: 'locker-ternopil-01',
      cellNumber: 'M-05',
      deliveredAt: '2026-12-02T10:00:00.000Z',
    },
  };
}

test('1. Успішна обробка події та запис у проєкцію SQLite', async () => {
  const dbPath = createTempDbPath('case1');
  const store = new EdapSqliteStore(dbPath);
  const broker = new RabbitEdaClient();
  await broker.connect();
  await broker.purgeQueues();

  try {
    const ev = makeEvent('evt-101', 'shp-101');
    await broker.publishDeliveredEvent(ev);
    const res = await broker.consumeSingleMessage(store);

    assert.equal(res.outcome, 'ACKED');
    assert.equal(store.getProcessedEventCount('evt-101'), 1);
    assert.equal(store.getDeliveredCount(), 1);
    assert.equal(store.getDeliveredByShipmentId('shp-101')?.last_event_id, 'evt-101');
  } finally {
    await broker.close();
    store.close();
  }
});

test('2. Дві публікації з однаковим event_id створюють лише один бізнес-результат', async () => {
  const dbPath = createTempDbPath('case2');
  const store = new EdapSqliteStore(dbPath);
  const broker = new RabbitEdaClient();
  await broker.connect();
  await broker.purgeQueues();

  try {
    const ev = makeEvent('evt-102-dup', 'shp-102');
    await broker.publishDeliveredEvent(ev);
    await broker.publishDeliveredEvent(ev);

    const first = await broker.consumeSingleMessage(store);
    const second = await broker.consumeSingleMessage(store);

    assert.equal(first.outcome, 'ACKED');
    assert.equal(second.outcome, 'ACKED');
    assert.equal(store.getProcessedEventCount('evt-102-dup'), 1);
    assert.equal(store.getDeliveredCount(), 1);
  } finally {
    await broker.close();
    store.close();
  }
});

test('3. Збій до COMMIT з подальшим повтором: після ретраю результат фіксується рівно 1 раз', async () => {
  const dbPath = createTempDbPath('case3');
  const store = new EdapSqliteStore(dbPath);
  store.failBeforeCommit = true;

  const broker = new RabbitEdaClient();
  await broker.connect();
  await broker.purgeQueues();

  try {
    const ev = makeEvent('evt-103-fail', 'shp-103');
    await broker.publishDeliveredEvent(ev);

    const res = await broker.consumeSingleMessage(store, { maxRetries: 2, retryDelayMs: 10 });
    assert.equal(res.outcome, 'ACKED');
    assert.equal(store.getProcessedEventCount('evt-103-fail'), 1);
    assert.equal(store.getDeliveredCount(), 1);
  } finally {
    await broker.close();
    store.close();
  }
});

test('4. Зупинка після COMMIT до ACK з повторною доставкою після рестарту: без дубля після перезапуску', async () => {
  const dbPath = createTempDbPath('case4');
  let store = new EdapSqliteStore(dbPath);
  const broker1 = new RabbitEdaClient();
  await broker1.connect();
  await broker1.purgeQueues();

  try {
    const ev = makeEvent('evt-104-restart', 'shp-104');
    await broker1.publishDeliveredEvent(ev);

    const stopped = await broker1.consumeSingleMessage(store, {
      stopAfterCommitBeforeAck: true,
    });
    assert.equal(stopped.outcome, 'STOPPED_BEFORE_ACK');
    assert.equal(store.getDeliveredCount(), 1);
  } finally {
    await broker1.close();
    store.close();
  }

  // Симулюємо перезапуск споживача та повторну доставку непідтвердженого повідомлення з RabbitMQ
  store = new EdapSqliteStore(dbPath);
  const broker2 = new RabbitEdaClient();
  await broker2.connect();

  try {
    const replayed = await broker2.consumeSingleMessage(store);
    assert.equal(replayed.outcome, 'ACKED');
    assert.equal(store.getProcessedEventCount('evt-104-restart'), 1);
    assert.equal(store.getDeliveredCount(), 1);
  } finally {
    await broker2.close();
    store.close();
  }
});

test('5. Невалідне повідомлення потрапляє у чергу помилок (DLQ) та фіксується для розбору', async () => {
  const dbPath = createTempDbPath('case5');
  const store = new EdapSqliteStore(dbPath);
  const broker = new RabbitEdaClient();
  await broker.connect();
  await broker.purgeQueues();

  try {
    await broker.publishRaw(Buffer.from('{"broken": true}', 'utf-8'));
    const res = await broker.consumeSingleMessage(store);

    assert.equal(res.outcome, 'SENT_TO_DLQ');
    assert.equal(store.getDeliveredCount(), 0);
    assert.equal(store.getFailedEvents().length, 1);
  } finally {
    await broker.close();
    store.close();
  }
});
