import { CellSize } from '../domain/value-objects.js';

export interface ReserveCellCommand {
  sagaId: string;
  operationId: string;
  shipmentId: string;
  lockerId: string;
  cellNumber: string;
  cellSize: CellSize;
}

export interface ConfirmShipmentCommand {
  sagaId: string;
  operationId: string;
  shipmentId: string;
  lockerId: string;
  cellNumber: string;
}

export interface ReleaseCellCommand {
  sagaId: string;
  operationId: string;
  shipmentId: string;
  lockerId: string;
  cellNumber: string;
  reason: string;
}

export interface CommandResult {
  success: boolean;
  message: string;
  idempotentReplay?: boolean;
}

export interface SagaLogEntry {
  timestamp: string;
  sagaId: string;
  step: string;
  operationId: string;
  outcome: 'SUCCESS' | 'FAILURE' | 'IDEMPOTENT_REPLAY';
  details: string;
}
