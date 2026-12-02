# Проєктування процесу з патерном Saga — ParcelHub

## 1. Обраний бізнес-процес та учасники
**Процес:** Оформлення та активація поштового відправлення (`ShipmentActivationSaga`), що складається з двох локальних операцій із компенсацією першої при відмові другої.

### Учасники та власники даних
1. **Saga Orchestrator (`ShipmentActivationOrchestrator`)** — координує послідовність кроків за `saga_id`, генерує/передає `operation_id` для кожного кроку, веде діагностичний журнал виконання та керує повтором компенсації.
2. **Locker Service (`LockerParticipant`)** — власник даних про комірки поштоматів (`cells`). Виконує локальну операцію `ReserveCell` і компенсаційну операцію `ReleaseCell`.
3. **Shipment Service (`ShipmentParticipant`)** — власник даних про відправлення (`shipments`). Виконує локальну операцію `ConfirmShipment` (підтвердження відправлення та фіксація резерву комірки).

---

## 2. Контракти команд та ідемпотентність

Усі команди містять `sagaId` (для трасування всього процесу) та `operationId` (унікальний ключ ідемпотентності конкретного кроку). Повторна команда з тим самим `operationId` повертає збережений результат без повторної зміни бізнес-стану.

| Команда | Відправник -> Отримувач | Обов'язкові поля контракту | Бізнес-ефект |
| :--- | :--- | :--- | :--- |
| **`ReserveCellCommand`** | Orchestrator -> LockerParticipant | `sagaId`, `operationId`, `shipmentId`, `lockerId`, `cellNumber`, `cellSize` | Переводить комірку зі стану `FREE` у `RESERVED` за вказаним `shipmentId`. |
| **`ConfirmShipmentCommand`** | Orchestrator -> ShipmentParticipant | `sagaId`, `operationId`, `shipmentId`, `lockerId`, `cellNumber` | Переводить відправлення зі стану `CREATED` у `CELL_RESERVED` -> `CONFIRMED`. |
| **`ReleaseCellCommand`** (Компенсація) | Orchestrator -> LockerParticipant | `sagaId`, `operationId`, `shipmentId`, `lockerId`, `cellNumber`, `reason` | Повертає комірку зі стану `RESERVED` у `FREE` при відмові другого кроку. |

---

## 3. Стани Saga та обробка збоїв

- `STARTED` — сагу запущено, розпочато крок 1 (`ReserveCell`).
- `CELL_RESERVED` — комірку успішно зарезервовано, виконується крок 2 (`ConfirmShipment`).
- `COMPLETED` — обидва кроки успішно виконані.
- `COMPENSATING` / `COMPENSATION_FAILED` — крок 2 завершився помилкою, але компенсація `ReleaseCell` ще не вдалася й очікує повторного виклику (`retryCompensation`).
- `COMPENSATED` — крок 2 завершився помилкою, а компенсація `ReleaseCell` успішно звільнила комірку (відправлення переведено в `CANCELLED`).

### Обмеження після перезапуску процесу (In-Memory симуляція)
У цій лабораторній роботі стан учасників, реєстр оброблених `operationId` та журнал саги зберігаються в оперативній пам'яті одного процесу Node.js. Після аварійного перезапуску процесу ці дані втрачаються, і оркестратор не зможе автоматично відновити незавершену сагу у стані `COMPENSATION_FAILED`. Для промислового використання стан саги та `operationId` мають зберігатися у персистентній БД (Transactional Outbox / Saga State Table), що розглядається далі у ЛР №6.
