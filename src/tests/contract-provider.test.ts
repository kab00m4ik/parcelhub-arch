import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AddressInfo } from 'node:net';
import { createShipmentsApp } from '../api/server.js';

interface ContractFile {
  interactions: Array<{
    description: string;
    request: {
      method: string;
      path: string;
      headers?: Record<string, string>;
      body?: Record<string, unknown>;
    };
    response: {
      status: number;
      requiredFields: Record<string, string>;
      expectedValues: Record<string, unknown>;
    };
  }>;
}

test('Contract Provider: реальний API задовольняє всі очікування з contracts/shipment-contract.json', async () => {
  const contractPath = path.resolve(process.cwd(), 'contracts/shipment-contract.json');
  const contract = JSON.parse(fs.readFileSync(contractPath, 'utf-8')) as ContractFile;

  const server = createShipmentsApp();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Взаємодія 1: POST /shipments
    const first = contract.interactions[0];
    const res1 = await fetch(`${baseUrl}${first.request.path}`, {
      method: first.request.method,
      headers: first.request.headers,
      body: JSON.stringify(first.request.body),
    });
    assert.equal(res1.status, first.response.status);
    const body1 = (await res1.json()) as Record<string, unknown>;

    for (const [field, expectedType] of Object.entries(first.response.requiredFields)) {
      assert.ok(field in body1, `Відсутнє обов'язкове поле "${field}"`);
      assert.equal(typeof body1[field], expectedType, `Невірний тип поля "${field}"`);
    }
    for (const [field, expectedVal] of Object.entries(first.response.expectedValues)) {
      assert.equal(body1[field], expectedVal);
    }

    // Підготовка стану провайдера перед другою взаємодією (резервування комірки)
    await fetch(`${baseUrl}/shipments/shp-contract-01/reserve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cellNumber: 'A-01' }),
    });

    // Взаємодія 2: GET /shipments/shp-contract-01
    const second = contract.interactions[1];
    const res2 = await fetch(`${baseUrl}${second.request.path}`, {
      method: second.request.method,
    });
    assert.equal(res2.status, second.response.status);
    const body2 = (await res2.json()) as Record<string, unknown>;

    for (const [field, expectedType] of Object.entries(second.response.requiredFields)) {
      assert.ok(field in body2, `Відсутнє обов'язкове поле "${field}"`);
      assert.equal(typeof body2[field], expectedType, `Невірний тип поля "${field}"`);
    }
    for (const [field, expectedVal] of Object.entries(second.response.expectedValues)) {
      assert.equal(body2[field], expectedVal);
    }
  } finally {
    server.close();
  }
});
