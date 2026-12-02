import test from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { ShipmentsApiClient } from '../api/client.js';
import { createShipmentsApp } from '../api/server.js';

async function startTestServer() {
  const server = createShipmentsApp();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  return { server, baseUrl, client: new ShipmentsApiClient(baseUrl) };
}

test('1. Успішний повний сценарій: створення -> читання -> резервування -> скасування', async () => {
  const { server, client } = await startTestServer();
  try {
    const created = await client.createShipment({
      id: 'shp-api-01',
      senderId: 'user-alice',
      recipientName: 'Андрій Мельник',
      lockerId: 'locker-01',
      cellSize: 'M',
      weightGrams: 3000,
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.status, 'CREATED');

    const fetched = await client.getShipment('shp-api-01');
    assert.equal(fetched.status, 200);
    assert.equal(fetched.data.id, 'shp-api-01');

    const reserved = await client.reserveCell('shp-api-01', 'B-11');
    assert.equal(reserved.status, 200);
    assert.equal(reserved.data.status, 'CELL_RESERVED');
    assert.equal(reserved.data.reservation?.cellNumber, 'B-11');

    const cancelled = await client.cancelShipment('shp-api-01', 'Тестове скасування');
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.data.status, 'CANCELLED');
  } finally {
    server.close();
  }
});

test('2. Некоректні дані: 400 при відсутності полів та 422 при перевищенні ліміту ваги', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const badTypesRes = await fetch(`${baseUrl}/shipments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'shp-bad' }),
    });
    assert.equal(badTypesRes.status, 400);

    const domainViolationRes = await fetch(`${baseUrl}/shipments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'shp-overweight',
        senderId: 'user-alice',
        recipientName: 'Андрій Мельник',
        lockerId: 'locker-01',
        cellSize: 'S',
        weightGrams: 5000,
      }),
    });
    assert.equal(domainViolationRes.status, 422);
  } finally {
    server.close();
  }
});

test('3. Відсутній ресурс повертає 404 Not Found', async () => {
  const { server, client } = await startTestServer();
  try {
    const res = await client.getShipment('non-existent-id');
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

test('4. Заборонений перехід стану повертає 409 Conflict', async () => {
  const { server, client } = await startTestServer();
  try {
    await client.createShipment({
      id: 'shp-api-04',
      senderId: 'user-alice',
      recipientName: 'Андрій Мельник',
      lockerId: 'locker-01',
      cellSize: 'M',
      weightGrams: 2000,
    });

    await client.cancelShipment('shp-api-04');
    // Повторне скасування або резервування після CANCELLED має повертати 409
    const secondCancel = await client.cancelShipment('shp-api-04');
    assert.equal(secondCancel.status, 409);

    const reserveAfterCancel = await client.reserveCell('shp-api-04', 'A-01');
    assert.equal(reserveAfterCancel.status, 409);
  } finally {
    server.close();
  }
});
