import { Shipment } from '../domain/shipment.js';
import { CellSize } from '../domain/value-objects.js';
import {
  CommandResult,
  ConfirmShipmentCommand,
  ReleaseCellCommand,
  ReserveCellCommand,
} from './contracts.js';

export interface LockerCellState {
  lockerId: string;
  cellNumber: string;
  size: CellSize;
  status: 'FREE' | 'RESERVED';
  reservedByShipmentId: string | null;
}

export class LockerParticipant {
  private readonly cells = new Map<string, LockerCellState>();
  private readonly processedOps = new Map<string, CommandResult>();
  public failNextRelease = false;

  constructor(initialCells: LockerCellState[]) {
    for (const cell of initialCells) {
      this.cells.set(this.key(cell.lockerId, cell.cellNumber), { ...cell });
    }
  }

  private key(lockerId: string, cellNumber: string): string {
    return `${lockerId}:${cellNumber}`;
  }

  getCellState(lockerId: string, cellNumber: string): LockerCellState | undefined {
    const cell = this.cells.get(this.key(lockerId, cellNumber));
    return cell ? { ...cell } : undefined;
  }

  reserveCell(cmd: ReserveCellCommand): CommandResult {
    const existing = this.processedOps.get(cmd.operationId);
    if (existing) {
      return { ...existing, idempotentReplay: true };
    }

    const cell = this.cells.get(this.key(cmd.lockerId, cmd.cellNumber));
    if (!cell) {
      const res: CommandResult = { success: false, message: 'Комірку не знайдено' };
      this.processedOps.set(cmd.operationId, res);
      return res;
    }

    if (cell.status !== 'FREE') {
      const res: CommandResult = { success: false, message: 'Комірка вже зайнята' };
      this.processedOps.set(cmd.operationId, res);
      return res;
    }

    if (cell.size !== cmd.cellSize) {
      const res: CommandResult = { success: false, message: 'Невідповідний розмір комірки' };
      this.processedOps.set(cmd.operationId, res);
      return res;
    }

    cell.status = 'RESERVED';
    cell.reservedByShipmentId = cmd.shipmentId;

    const res: CommandResult = {
      success: true,
      message: `Комірку ${cmd.cellNumber} зарезервовано для ${cmd.shipmentId}`,
    };
    this.processedOps.set(cmd.operationId, res);
    return res;
  }

  releaseCell(cmd: ReleaseCellCommand): CommandResult {
    const existing = this.processedOps.get(cmd.operationId);
    if (existing) {
      return { ...existing, idempotentReplay: true };
    }

    if (this.failNextRelease) {
      this.failNextRelease = false;
      // Тимчасова помилка НЕ записується в processedOps, щоб дозволити повторення компенсації
      return {
        success: false,
        message: 'Тимчасовий збій контролера поштомата під час звільнення комірки',
      };
    }

    const cell = this.cells.get(this.key(cmd.lockerId, cmd.cellNumber));
    if (!cell) {
      const res: CommandResult = { success: false, message: 'Комірку не знайдено' };
      this.processedOps.set(cmd.operationId, res);
      return res;
    }

    if (cell.status === 'RESERVED' && cell.reservedByShipmentId === cmd.shipmentId) {
      cell.status = 'FREE';
      cell.reservedByShipmentId = null;
    }

    const res: CommandResult = {
      success: true,
      message: `Комірку ${cmd.cellNumber} звільнено (${cmd.reason})`,
    };
    this.processedOps.set(cmd.operationId, res);
    return res;
  }
}

export class ShipmentParticipant {
  private readonly shipments = new Map<string, Shipment>();
  private readonly processedOps = new Map<string, CommandResult>();
  public failNextConfirm = false;

  constructor(initialShipments: Shipment[]) {
    for (const shipment of initialShipments) {
      this.shipments.set(shipment.id, shipment);
    }
  }

  getShipment(shipmentId: string): Shipment | undefined {
    return this.shipments.get(shipmentId);
  }

  confirmShipment(cmd: ConfirmShipmentCommand): CommandResult {
    const existing = this.processedOps.get(cmd.operationId);
    if (existing) {
      return { ...existing, idempotentReplay: true };
    }

    const shipment = this.shipments.get(cmd.shipmentId);
    if (!shipment) {
      const res: CommandResult = { success: false, message: 'Відправлення не знайдено' };
      this.processedOps.set(cmd.operationId, res);
      return res;
    }

    if (this.failNextConfirm) {
      this.failNextConfirm = false;
      const res: CommandResult = {
        success: false,
        message: 'Помилка підтвердження відправлення (крок 2 відхилено)',
      };
      this.processedOps.set(cmd.operationId, res);
      return res;
    }

    try {
      shipment.reserveCell(cmd.cellNumber);
      shipment.confirm();
      const res: CommandResult = {
        success: true,
        message: `Відправлення ${cmd.shipmentId} підтверджено у комірці ${cmd.cellNumber}`,
      };
      this.processedOps.set(cmd.operationId, res);
      return res;
    } catch (error) {
      const res: CommandResult = {
        success: false,
        message: error instanceof Error ? error.message : 'Доменна помилка підтвердження',
      };
      this.processedOps.set(cmd.operationId, res);
      return res;
    }
  }

  cancelShipmentOnCompensation(shipmentId: string, reason: string): void {
    const shipment = this.shipments.get(shipmentId);
    if (shipment && shipment.status !== 'CANCELLED' && shipment.status !== 'DELIVERED') {
      shipment.cancel(reason);
    }
  }
}
