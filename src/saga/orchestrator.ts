import { CellSize } from '../domain/value-objects.js';
import { SagaLogEntry } from './contracts.js';
import { LockerParticipant, ShipmentParticipant } from './participants.js';

export type SagaStatus =
  | 'STARTED'
  | 'CELL_RESERVED'
  | 'COMPLETED'
  | 'COMPENSATION_FAILED'
  | 'COMPENSATED'
  | 'FAILED_NO_COMPENSATION_NEEDED';

export interface SagaExecutionInput {
  sagaId: string;
  reserveOperationId: string;
  confirmOperationId: string;
  releaseOperationId: string;
  shipmentId: string;
  lockerId: string;
  cellNumber: string;
  cellSize: CellSize;
}

export interface SagaRecord {
  input: SagaExecutionInput;
  status: SagaStatus;
}

export class ShipmentActivationOrchestrator {
  private readonly sagas = new Map<string, SagaRecord>();
  private readonly logs: SagaLogEntry[] = [];

  constructor(
    private readonly lockerParticipant: LockerParticipant,
    private readonly shipmentParticipant: ShipmentParticipant,
  ) {}

  getSagaStatus(sagaId: string): SagaStatus | undefined {
    return this.sagas.get(sagaId)?.status;
  }

  getLogs(sagaId?: string): SagaLogEntry[] {
    return sagaId ? this.logs.filter((entry) => entry.sagaId === sagaId) : [...this.logs];
  }

  execute(input: SagaExecutionInput): SagaStatus {
    const existing = this.sagas.get(input.sagaId);
    if (existing && (existing.status === 'COMPLETED' || existing.status === 'COMPENSATED')) {
      this.log(input.sagaId, 'SAGA_REPLAY', input.confirmOperationId, 'IDEMPOTENT_REPLAY', `Сага вже у фінальному стані ${existing.status}`);
      return existing.status;
    }

    const record: SagaRecord = existing ?? { input, status: 'STARTED' };
    this.sagas.set(input.sagaId, record);

    // Крок 1: Резервування комірки
    const reserveRes = this.lockerParticipant.reserveCell({
      sagaId: input.sagaId,
      operationId: input.reserveOperationId,
      shipmentId: input.shipmentId,
      lockerId: input.lockerId,
      cellNumber: input.cellNumber,
      cellSize: input.cellSize,
    });

    this.log(
      input.sagaId,
      'STEP_1_RESERVE_CELL',
      input.reserveOperationId,
      reserveRes.idempotentReplay
        ? 'IDEMPOTENT_REPLAY'
        : reserveRes.success
          ? 'SUCCESS'
          : 'FAILURE',
      reserveRes.message,
    );

    if (!reserveRes.success) {
      record.status = 'FAILED_NO_COMPENSATION_NEEDED';
      return record.status;
    }

    record.status = 'CELL_RESERVED';

    // Крок 2: Підтвердження відправлення
    const confirmRes = this.shipmentParticipant.confirmShipment({
      sagaId: input.sagaId,
      operationId: input.confirmOperationId,
      shipmentId: input.shipmentId,
      lockerId: input.lockerId,
      cellNumber: input.cellNumber,
    });

    this.log(
      input.sagaId,
      'STEP_2_CONFIRM_SHIPMENT',
      input.confirmOperationId,
      confirmRes.idempotentReplay
        ? 'IDEMPOTENT_REPLAY'
        : confirmRes.success
          ? 'SUCCESS'
          : 'FAILURE',
      confirmRes.message,
    );

    if (confirmRes.success) {
      record.status = 'COMPLETED';
      return record.status;
    }

    // Компенсація кроку 1 при помилці кроку 2
    return this.runCompensation(record, confirmRes.message);
  }

  retryCompensation(sagaId: string): SagaStatus {
    const record = this.sagas.get(sagaId);
    if (!record) {
      throw new Error(`Сагу ${sagaId} не знайдено`);
    }
    if (record.status === 'COMPENSATED') {
      return record.status;
    }
    if (record.status !== 'COMPENSATION_FAILED') {
      throw new Error(`Повтор компенсації недоступний у стані ${record.status}`);
    }

    return this.runCompensation(record, 'Retry compensation after failure');
  }

  private runCompensation(record: SagaRecord, reason: string): SagaStatus {
    const { input } = record;
    const releaseRes = this.lockerParticipant.releaseCell({
      sagaId: input.sagaId,
      operationId: input.releaseOperationId,
      shipmentId: input.shipmentId,
      lockerId: input.lockerId,
      cellNumber: input.cellNumber,
      reason,
    });

    this.log(
      input.sagaId,
      'COMPENSATE_RELEASE_CELL',
      input.releaseOperationId,
      releaseRes.idempotentReplay
        ? 'IDEMPOTENT_REPLAY'
        : releaseRes.success
          ? 'SUCCESS'
          : 'FAILURE',
      releaseRes.message,
    );

    if (releaseRes.success) {
      this.shipmentParticipant.cancelShipmentOnCompensation(input.shipmentId, reason);
      record.status = 'COMPENSATED';
    } else {
      record.status = 'COMPENSATION_FAILED';
    }

    return record.status;
  }

  private log(
    sagaId: string,
    step: string,
    operationId: string,
    outcome: SagaLogEntry['outcome'],
    details: string,
  ): void {
    this.logs.push({
      timestamp: new Date().toISOString(),
      sagaId,
      step,
      operationId,
      outcome,
      details,
    });
  }
}
