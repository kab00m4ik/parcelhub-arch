import test from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import {
  EXPECTED_AUDIENCE,
  EXPECTED_ISSUER,
  LocalJwtService,
} from '../auth/jwt-service.js';
import { createProtectedShipmentsServer } from '../auth/protected-shipments-server.js';

async function setupAuthServer() {
  const jwtService = new LocalJwtService(process.env.JWT_SECRET);
  const server = createProtectedShipmentsServer(jwtService);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  return { server, baseUrl, jwtService };
}

test('1. Дозволений доступ: власник створює, читає та скасовує власне відправлення', async () => {
  const { server, baseUrl, jwtService } = await setupAuthServer();
  try {
    const aliceToken = await jwtService.issueToken({ sub: 'user-alice', role: 'customer' });

    const createRes = await fetch(`${baseUrl}/shipments`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        id: 'shp-auth-01',
        recipientName: 'Марія Іваненко',
        lockerId: 'locker-01',
        cellSize: 'M',
        weightGrams: 2200,
      }),
    });
    assert.equal(createRes.status, 201);

    const getRes = await fetch(`${baseUrl}/shipments/shp-auth-01`, {
      headers: { authorization: `Bearer ${aliceToken}` },
    });
    assert.equal(getRes.status, 200);

    const cancelRes = await fetch(`${baseUrl}/shipments/shp-auth-01/cancel`, {
      method: 'POST',
      headers: { authorization: `Bearer ${aliceToken}` },
    });
    assert.equal(cancelRes.status, 200);
  } finally {
    server.close();
  }
});

test('2. Відсутній токен повертає 401', async () => {
  const { server, baseUrl } = await setupAuthServer();
  try {
    const res = await fetch(`${baseUrl}/shipments/shp-auth-02`);
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('3. Змінений підпис токена повертає 401', async () => {
  const { server, baseUrl, jwtService } = await setupAuthServer();
  try {
    const token = await jwtService.issueToken({ sub: 'user-alice', role: 'customer' });
    const parts = token.split('.');
    const tamperedSignature = parts[2].slice(0, -1) + (parts[2].endsWith('a') ? 'b' : 'a');
    const tamperedToken = `${parts[0]}.${parts[1]}.${tamperedSignature}`;

    const res = await fetch(`${baseUrl}/shipments/shp-auth-03`, {
      headers: { authorization: `Bearer ${tamperedToken}` },
    });
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('4. Прострочений токен (exp у минулому) повертає 401', async () => {
  const { server, baseUrl, jwtService } = await setupAuthServer();
  try {
    const expiredToken = await jwtService.issueToken({
      sub: 'user-alice',
      role: 'customer',
      expiresIn: '-5s',
    });

    const res = await fetch(`${baseUrl}/shipments/shp-auth-04`, {
      headers: { authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('5. Неправильна аудиторія (aud) повертає 401', async () => {
  const { server, baseUrl, jwtService } = await setupAuthServer();
  try {
    const wrongAudToken = await jwtService.issueToken({
      sub: 'user-alice',
      role: 'customer',
      audience: 'wrong-audience',
    });

    const res = await fetch(`${baseUrl}/shipments/shp-auth-05`, {
      headers: { authorization: `Bearer ${wrongAudToken}` },
    });
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('6. Неправильний емітент (iss) повертає 401', async () => {
  const { server, baseUrl, jwtService } = await setupAuthServer();
  try {
    const wrongIssToken = await jwtService.issueToken({
      sub: 'user-alice',
      role: 'customer',
      issuer: 'untrusted-issuer',
    });

    const res = await fetch(`${baseUrl}/shipments/shp-auth-06`, {
      headers: { authorization: `Bearer ${wrongIssToken}` },
    });
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('7. Заборонена роль (operator намагається створити відправлення) повертає 403', async () => {
  const { server, baseUrl, jwtService } = await setupAuthServer();
  try {
    const operatorToken = await jwtService.issueToken({ sub: 'operator-oleksii', role: 'operator' });

    const res = await fetch(`${baseUrl}/shipments`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${operatorToken}`,
      },
      body: JSON.stringify({
        id: 'shp-auth-07',
        recipientName: 'Тест',
        lockerId: 'locker-01',
        cellSize: 'S',
        weightGrams: 500,
      }),
    });
    assert.equal(res.status, 403);
  } finally {
    server.close();
  }
});

test('8. Доступ до чужого обʼєкта (user-bob читає/скасовує відправлення user-alice) повертає 403 і не змінює стан', async () => {
  const { server, baseUrl, jwtService } = await setupAuthServer();
  try {
    const aliceToken = await jwtService.issueToken({ sub: 'user-alice', role: 'customer' });
    const bobToken = await jwtService.issueToken({ sub: 'user-bob', role: 'customer' });

    await fetch(`${baseUrl}/shipments`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        id: 'shp-alice-private',
        recipientName: 'Отримувач Аліси',
        lockerId: 'locker-01',
        cellSize: 'M',
        weightGrams: 1800,
      }),
    });

    const readForeign = await fetch(`${baseUrl}/shipments/shp-alice-private`, {
      headers: { authorization: `Bearer ${bobToken}` },
    });
    assert.equal(readForeign.status, 403);

    const cancelForeign = await fetch(`${baseUrl}/shipments/shp-alice-private/cancel`, {
      method: 'POST',
      headers: { authorization: `Bearer ${bobToken}` },
    });
    assert.equal(cancelForeign.status, 403);

    // Перевіряємо, що стан відправлення Аліси залишився CREATED
    const checkAlice = await fetch(`${baseUrl}/shipments/shp-alice-private`, {
      headers: { authorization: `Bearer ${aliceToken}` },
    });
    const body = (await checkAlice.json()) as { status: string };
    assert.equal(body.status, 'CREATED');
    assert.equal(EXPECTED_ISSUER, 'parcelhub-auth-local');
    assert.equal(EXPECTED_AUDIENCE, 'parcelhub-api');
  } finally {
    server.close();
  }
});
