# Подійна взаємодія та ідемпотентність — ParcelHub

## 1. Обрана подія та споживач
- **Подія (факт завершення операції):** `ShipmentDelivered` — фіксує факт успішної видачі посилки отримувачу у поштоматі.
- **Споживач (`DeliveryProjectionConsumer`):** оновлює проєкцію звітності/історії доставок у локальній базі SQLite (`delivered_shipments`) та фіксує оброблений `event_id` у таблиці `processed_events` в межах однієї SQLite-транзакції.

### Схема події `ShipmentDelivered` (v1)
```json
{
  "event_id": "evt-9001",
  "event_type": "ShipmentDelivered",
  "schema_version": 1,
  "occurred_at": "2026-12-02T10:30:00.000Z",
  "aggregate_id": "shp-6001",
  "payload": {
    "shipmentId": "shp-6001",
    "senderId": "user-alice",
    "lockerId": "locker-ternopil-01",
    "cellNumber": "M-14",
    "deliveredAt": "2026-12-02T10:30:00.000Z"
  }
}
