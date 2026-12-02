import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { ShipmentsApiClient } from '../api/client.js';

interface ContractFile {
  interactions: Array<{
    description: string;
    request: {
      method: string;
      path: string;
      body?: Record<string, unknown>;
    };
    response: {
      status: number;
      requiredFields: Record<string, string>;
      expectedValues: Record<string, unknown>;
    };
  }>;
}

test('Contract Consumer: клієнт коректно обробляє відповіді, описані у contracts/shipment-contract.json', async () => {
  const contractPath = path.resolve(process.cwd(), 'contracts/shipment-contract.json');
  const contract = JSON.parse(fs.readFileSync(contractPath, 'utf-8')) as ContractFile;

  const mockServer = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/shipments') {
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'shp-contract-01',
          senderId: 'user-alice',
          recipientName: 'Тарас Шевченко',
          lockerId: 'locker-ternopil-01',
          cellSize: 'M',
          weightGrams: 2500,
          status: 'CREATED',
          reservation: null,
          extraOptionalField: 'tolerated-by-consumer',
        }),
      );
      return;
    }

    if (req.method === 'GET' && req.url === '/shipments/shp-contract-01') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'shp-contract-01',
          senderId: 'user-alice',
          recipientName: 'Тарас Шевченко',
          lockerId: 'locker-ternopil-01',
          cellSize: 'M',
          weightGrams: 2500,
          status: 'CELL_RESERVED',
          reservation: { lockerId: 'locker-ternopil-01', cellNumber: 'A-01', size: 'M' },
        }),
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const { port } = mockServer.address() as AddressInfo;
  const client = new ShipmentsApiClient(`http://127.0.0.1:${port}`);

  try {
    const createInteraction = contract.interactions[0];
    const createRes = await client.createShipment(
      createInteraction.request.body as Parameters<ShipmentsApiClient['createShipment']>[0],
    );
    assert.equal(createRes.status, createInteraction.response.status);
    assert.equal(createRes.data.id, createInteraction.response.expectedValues.id);
    assert.equal(createRes.data.status, createInteraction.response.expectedValues.status);

    const getInteraction = contract.interactions[1];
    const getRes = await client.getShipment('shp-contract-01');
    assert.equal(getRes.status, getInteraction.response.status);
    assert.equal(getRes.data.status, getInteraction.response.expectedValues.status);
  } finally {
    mockServer.close();
  }
});
