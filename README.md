# ParcelHub

Вебсистема бронювання комірок поштоматів і керування поштовими відправленнями.

## Структура проєкту
- `contracts/` — контрактні очікування API (`shipment-contract.json`).
- `diagrams/` — вихідні діаграми (`.mmd`) та експортовані зображення (`diagrams/exports/`).
- `docs/` — документація лабораторних робіт (`01`..`08`) та архітектурні рішення (`docs/adr/0001`..`0008`).
- `src/` — вихідний код доменного ядра, Saga, оцінювання, REST API, EDA, API Gateway, контролю доступу та автоматичні тести (`src/tests/`).
- `docker-compose.yml` — конфігурація локального брокера RabbitMQ (`rabbitmq:3.13-management`).
- `openapi.yaml` — специфікація REST API (OpenAPI 3.1.1).

## Версії інструментів та безпека
- **Node.js:** v20+
- **TypeScript:** ^5.7.0
- **OpenAPI:** 3.1.1
- **RabbitMQ:** 3.13-management (Docker Compose)
- **Основні пакети:** `jose`, `amqplib`, `better-sqlite3`, `tsx`
- Секрети та паролі у репозиторії не зберігаються: для ЛР №8 навчальний секрет JWT генерується автоматично в пам'яті або зчитується зі змінної середовища `JWT_SECRET`, а локальні HTTP-сервери запускаються на `127.0.0.1`.

## Зміст лабораторних робіт
1. **ЛР №1 (Вимоги, архітектурні стилі та C4):** `docs/01-system-and-requirements.md`, `docs/adr/0001-modular-monolith.md`, `diagrams/c4-context.mmd`, `diagrams/c4-container.mmd`, `diagrams/exports/`.
2. **ЛР №2 (DDD, доменне ядро, порти й адаптери):** `docs/02-ddd-model.md`, `docs/adr/0002-hexagonal-domain-core.md`, `diagrams/context-map.mmd`, `src/domain/`, `src/infrastructure/in-memory-shipment-repository.ts`, `src/tests/shipment.test.ts`.
3. **ЛР №3 (Взаємодія компонентів, патерн Saga):** `docs/03-saga-design.md`, `diagrams/saga-sequence.mmd`, `src/saga/`, `src/tests/saga.test.ts`.
4. **ЛР №4 (Оцінювання архітектури, ATAM/CBAM):** `docs/04-architecture-evaluation.md`, `docs/adr/0003-deployment-configuration.md`, `src/evaluation/evaluate.ts`.
5. **ЛР №5 (Проєктування API та перевірка контрактів):** `openapi.yaml`, `docs/adr/0004-rest-api-style.md`, `contracts/shipment-contract.json`, `src/api/`, `src/tests/api.test.ts`, `src/tests/contract-consumer.test.ts`, `src/tests/contract-provider.test.ts`.
6. **ЛР №6 (Подійна взаємодія та ідемпотентність):** `docker-compose.yml`, `docs/06-event-driven-and-idempotency.md`, `docs/adr/0005-rabbitmq-vs-kafka.md`, `diagrams/eda-flow.mmd`, `src/eda/`, `src/tests/eda.test.ts`.
7. **ЛР №7 (API Gateway та захист від каскадних відмов):** `docs/07-gateway-and-resilience.md`, `docs/adr/0006-resilience-tradeoffs.md` (Superseded by ADR-0008), `diagrams/gateway-architecture.mmd`, `src/gateway/`, `src/tests/gateway.test.ts`.
8. **ЛР №8 (Контроль доступу та підсумкова оцінка):** `docs/08-security-and-final-eval.md`, `diagrams/auth-trust-boundaries.mmd`, `docs/adr/0007-jwt-access-control.md`, `docs/adr/0008-revised-resilience-timeouts.md`, `src/auth/`, `src/gateway/sensitivity-experiment.ts`, `src/tests/auth.test.ts`.

## Команди локального відтворення

```bash
npm install

npm run test:domain      # ЛР 2: доменне ядро (5 тестів)
npm run test:saga        # ЛР 3: оркестрована Saga (4 тести)
npm run evaluate         # ЛР 4: багатометриковий розрахунок конфігурацій
npm run test:api         # ЛР 5: REST API (4 тести)
npm run test:contract    # ЛР 5: контрактні тести споживача і провайдера (2 тести)

# ЛР 6 (потрібен запущений Docker):
docker compose up -d
npm run test:eda         # 5 перевірок RabbitMQ + SQLite

# ЛР 7:
npm run test:gateway     # 6 перевірок API Gateway та стійкості
npm run bench:gateway    # порівняння 30 запитів ДО та ПІСЛЯ захисту (стан щоразу створюється заново у скрипті)

# ЛР 8:
npm run test:auth        # 8 перевірок JWT, RBAC та ownership
npm run exp:sensitivity  # експеримент чутливості timeout (120мс vs 400мс)
