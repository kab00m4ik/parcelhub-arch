import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainError } from '../domain/errors.js';
import { Shipment } from '../domain/shipment.js';
import { InMemoryShipmentRepository } from '../infrastructure/in-memory-shipment-repository.js';

test('1. Коректне створення відправлення та збереження в InMemoryShipmentRepository', async () => {
  const repo = new InMemoryShipmentRepository();
  const shipment = Shipment.create({
    id: 'shp-1001',
    senderId: 'user-alice',
    recipientName: 'Іван Петренко',
    lockerId: 'locker-ternopil-01',
    cellSize: 'M',
    weightGrams: 4500,
  });

  await repo.save(shipment);
  const loaded = await repo.findById('shp-1001');

  assert.ok(loaded);
  assert.equal(loaded.id, 'shp-1001');
  assert.equal(loaded.status, 'CREATED');
  assert.equal(loaded.weight.grams, 4500);
});

test('2. Відхилення недопустимого значення ваги (<= 0 або > 30000 г)', () => {
  assert.throws(
    () =>
      Shipment.create({
        id: 'shp-1002',
        senderId: 'user-alice',
        recipientName: 'Іван Петренко',
        lockerId: 'locker-ternopil-01',
        cellSize: 'S',
        weightGrams: 0,
      }),
    DomainError,
  );
});

test('3. Порушення інваріанта: вага перевищує місткість обраної комірки', () => {
  assert.throws(
    () =>
      Shipment.create({
        id: 'shp-1003',
        senderId: 'user-alice',
        recipientName: 'Іван Петренко',
        lockerId: 'locker-ternopil-01',
        cellSize: 'S', // ліміт 3000 г
        weightGrams: 5000,
      }),
    DomainError,
  );
});

test('4. Заборонений перехід стану: підтвердження без резервування комірки або скасування після видачі', () => {
  const shipment = Shipment.create({
    id: 'shp-1004',
    senderId: 'user-alice',
    recipientName: 'Іван Петренко',
    lockerId: 'locker-ternopil-01',
    cellSize: 'M',
    weightGrams: 2000,
  });

  // Не можна підтвердити без попереднього reserveCell()
  assert.throws(() => shipment.confirm(), DomainError);

  shipment.reserveCell('A-12');
  shipment.confirm();
  shipment.markDelivered();

  // Не можна скасувати вже видану посилку
  assert.throws(() => shipment.cancel(), DomainError);
});

test('5. Формування доменних подій після успішних операцій', () => {
  const shipment = Shipment.create({
    id: 'shp-1005',
    senderId: 'user-alice',
    recipientName: 'Іван Петренко',
    lockerId: 'locker-ternopil-01',
    cellSize: 'L',
    weightGrams: 12000,
  });

  shipment.reserveCell('B-04');
  shipment.confirm();

  const events = shipment.pullDomainEvents();
  assert.equal(events.length, 3);
  assert.deepEqual(
    events.map((e) => e.eventType),
    ['ShipmentCreated', 'ShipmentCellReserved', 'ShipmentConfirmed'],
  );
  assert.equal(shipment.pullDomainEvents().length, 0);
});
