import { DomainError } from './errors.js';

export type CellSize = 'S' | 'M' | 'L';

const MAX_WEIGHT_BY_SIZE: Record<CellSize, number> = {
  S: 3000,
  M: 10000,
  L: 30000,
};

export class ParcelWeight {
  private constructor(public readonly grams: number) {}

  static create(grams: number): ParcelWeight {
    if (!Number.isInteger(grams) || grams < 1 || grams > 30000) {
      throw new DomainError('Вага посилки має бути цілим числом від 1 до 30000 грамів');
    }
    return new ParcelWeight(grams);
  }

  fitsInCell(size: CellSize): boolean {
    return this.grams <= MAX_WEIGHT_BY_SIZE[size];
  }

  equals(other: ParcelWeight): boolean {
    return this.grams === other.grams;
  }
}

export class LockerCellReservation {
  private constructor(
    public readonly lockerId: string,
    public readonly cellNumber: string,
    public readonly size: CellSize,
  ) {}

  static create(lockerId: string, cellNumber: string, size: CellSize): LockerCellReservation {
    if (!lockerId.trim() || !cellNumber.trim()) {
      throw new DomainError('Ідентифікатор поштомата та номер комірки не можуть бути порожніми');
    }
    return new LockerCellReservation(lockerId.trim(), cellNumber.trim(), size);
  }

  equals(other: LockerCellReservation): boolean {
    return (
      this.lockerId === other.lockerId &&
      this.cellNumber === other.cellNumber &&
      this.size === other.size
    );
  }
}
