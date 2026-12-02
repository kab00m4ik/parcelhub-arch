import test from 'node:test';
import assert from 'node:assert/strict';
import { Shipment } from '../domain/shipment.js';
import { ShipmentActivationOrchestrator } from '../saga/orchestrator.js';
import { LockerParticipant, ShipmentParticipant } from '../saga/participants.js';

function createFixture() {
  const shipment = Shipment.create({
    id: 'shp-2001',
    senderId: 'user-alice',
    recipientName: 'Олена Коваль',
    lockerId: 'locker-01',
    cellSize: 'M',
    weightGrams: 3500,
  });

  const lockerParticipant = new LockerParticipant([
    {
      lockerId: 'locker-01',
      cellNumber: 'C-01',
      size: 'M',
      status: 'FREE',
      reservedByShipmentId: null,
    },
  ]);

  const shipmentParticipant = new ShipmentParticipant([shipment]);
  const orchestrator = new ShipmentActivationOrchestrator(
    lockerParticipant,
    shipmentParticipant,
  );

  return { shipment, lockerParticipant, shipmentParticipant, orchestrator };
}

test('1. Успішний процес Saga: комірка RESERVED, відправлення CONFIRMED', () => {
  const { shipment, lockerParticipant, orchestrator } = createFixture();

  const status = orchestrator.execute({
    sagaId: 'saga-01',
    reserveOperationId: 'op-res-01',
    confirmOperationId: 'op-conf-01',
    releaseOperationId: 'op-rel-01',
    shipmentId: 'shp-2001',
    lockerId: 'locker-01',
    cellNumber: 'C-01',
    cellSize: 'M',
  });

  assert.equal(status, 'COMPLETED');
  assert.equal(shipment.status, 'CONFIRMED');
  assert.equal(lockerParticipant.getCellState('locker-01', 'C-01')?.status, 'RESERVED');
  assert.equal(orchestrator.getLogs('saga-01').length, 2);
});

test('2. Відмова другого кроку з компенсацією: комірка повертається у FREE, відправлення CANCELLED', () => {
  const { shipment, lockerParticipant, shipmentParticipant, orchestrator } = createFixture();
  shipmentParticipant.failNextConfirm = true;

  const status = orchestrator.execute({
    sagaId: 'saga-02',
    reserveOperationId: 'op-res-02',
    confirmOperationId: 'op-conf-02',
    releaseOperationId: 'op-rel-02',
    shipmentId: 'shp-2001',
    lockerId: 'locker-01',
    cellNumber: 'C-01',
    cellSize: 'M',
  });

  assert.equal(status, 'COMPENSATED');
  assert.equal(shipment.status, 'CANCELLED');
  const cell = lockerParticipant.getCellState('locker-01', 'C-01');
  assert.equal(cell?.status, 'FREE');
  assert.equal(cell?.reservedByShipmentId, null);
});

test('3. Повтор команд із тим самим operation_id без повторного бізнес-ефекту', () => {
  const { lockerParticipant, shipmentParticipant, orchestrator } = createFixture();

  const res1 = lockerParticipant.reserveCell({
    sagaId: 'saga-03',
    operationId: 'op-res-03',
    shipmentId: 'shp-2001',
    lockerId: 'locker-01',
    cellNumber: 'C-01',
    cellSize: 'M',
  });
  const res2 = lockerParticipant.reserveCell({
    sagaId: 'saga-03',
    operationId: 'op-res-03',
    shipmentId: 'shp-2001',
    lockerId: 'locker-01',
    cellNumber: 'C-01',
    cellSize: 'M',
  });

  assert.equal(res1.success, true);
  assert.equal(res2.success, true);
  assert.equal(res2.idempotentReplay, true);

  const conf1 = shipmentParticipant.confirmShipment({
    sagaId: 'saga-03',
    operationId: 'op-conf-03',
    shipmentId: 'shp-2001',
    lockerId: 'locker-01',
    cellNumber: 'C-01',
  });
  const conf2 = shipmentParticipant.confirmShipment({
    sagaId: 'saga-03',
    operationId: 'op-conf-03',
    shipmentId: 'shp-2001',
    lockerId: 'locker-01',
    cellNumber: 'C-01',
  });

  assert.equal(conf1.success, true);
  assert.equal(conf2.success, true);
  assert.equal(conf2.idempotentReplay, true);

  const sagaStatus = orchestrator.execute({
    sagaId: 'saga-03',
    reserveOperationId: 'op-res-03',
    confirmOperationId: 'op-conf-03',
    releaseOperationId: 'op-rel-03',
    shipmentId: 'shp-2001',
    lockerId: 'locker-01',
    cellNumber: 'C-01',
    cellSize: 'M',
  });
  assert.equal(sagaStatus, 'COMPLETED');
});

test('4. Помилка компенсації залишає COMPENSATION_FAILED, а повторний виклик завершує COMPENSATED', () => {
  const { shipment, lockerParticipant, shipmentParticipant, orchestrator } = createFixture();
  shipmentParticipant.failNextConfirm = true;
  lockerParticipant.failNextRelease = true;

  const firstAttempt = orchestrator.execute({
    sagaId: 'saga-04',
    reserveOperationId: 'op-res-04',
    confirmOperationId: 'op-conf-04',
    releaseOperationId: 'op-rel-04',
    shipmentId: 'shp-2001',
    lockerId: 'locker-01',
    cellNumber: 'C-01',
    cellSize: 'M',
  });

  assert.equal(firstAttempt, 'COMPENSATION_FAILED');
  assert.equal(lockerParticipant.getCellState('locker-01', 'C-01')?.status, 'RESERVED');

  const retryAttempt = orchestrator.retryCompensation('saga-04');
  assert.equal(retryAttempt, 'COMPENSATED');
  assert.equal(shipment.status, 'CANCELLED');
  assert.equal(lockerParticipant.getCellState('locker-01', 'C-01')?.status, 'FREE');
});
