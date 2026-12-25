# Database expertise: Revamp — База данных, описание и обоснование

21 ноября 2026

## 1. Репозиторий и README

Код и документация БД лежат в публичном репозитории [yurykurouski/revamp-dev](https://github.com/yurykurouski/revamp-dev): читать его может любой, вход не нужен. Описание запуска, пользователей MongoDB и миграций — в `README.md` (раздел «MongoDB users»).

Ключей и паролей в репозитории нет. В Git лежат только шаблоны `.env.example` и `.env.production.example` с пустыми значениями; файл `.env` внесён в `.gitignore`. Локальные пароли `MONGO_*_PASSWORD` генерирует `npm run setup`, а производственный `MONGODB_URI` хранится в секретах окружения `production` на GitHub.

| Что | Где в репозитории |
| --- | --- |
| Схемы коллекций (Mongoose) | `packages/db/src/models/*.model.ts` |
| Запуск MongoDB, replica set `rs0` | `docker-compose.dev.yml` (разработка), `docker-compose.yml` (вся система, REV-304) |
| Создание ролей и replica set | `scripts/mongo/ensure-ready.js` |
| Проверка прав ролей | `scripts/check-mongo-roles.ts` (`npm run db:check-roles`) |
| Миграции | `apps/api/src/scripts/*.ts`, `packages/db/src/lead-children-migration.ts` |
| Тесты БД (в том числе на настоящем `mongod`) | `packages/db/__tests__`, `packages/db/src/__tests__` |
| Архитектура и ER-диаграмма | [`blueprint.md` §4](https://github.com/yurykurouski/revamp-docs) в репозитории `revamp-docs` |

## 2. Почему MongoDB

Выбор зафиксирован в ADR 2 (`research.md`): MongoDB с Mongoose вместо PostgreSQL, потому что основные данные системы — глубоко вложенные отчёты аудита, которые читают целиком.

1. **Отчёт аудита — один документ.** `Audit` содержит оценки, метрики LCP/CLS, дерево нарушений axe-core, критику дизайна, брендовые цвета и извлечённые контакты. В реляционной базе это десятки таблиц и JOIN при каждом показе отчёта оператору; здесь — один запрос по `leadId`.
2. **Схема меняется часто.** Новые проверки добавляются каждый тикет (например, `metaDescription` и `singleH1` в REV-118). Бывшие аудиты остаются без этих полей, и дашборд показывает «не проверено». Для этого не нужен `ALTER TABLE` и простой.
3. **Доступ всегда от лида.** Все запросы — «всё по одному `leadId`», «лиды по статусу», «события по `trackingToken`». Сложных аналитических соединений нет, поэтому преимущество SQL здесь не реализуется.
4. **Транзакции доступны.** Локально MongoDB 7.0 работает как одноузловой replica set `rs0`, в продакшене — MongoDB Atlas (`revamp_prod`). Replica set даёт возможность транзакций. Добавление лида — одна транзакция: лид и его первый аудит вставляются вместе (`createLeadWithAudit`, REV-202); одобрение письма — тоже: статус лида и кампания пишутся вместе (`approveOutreachWithCampaign`, REV-203); демо-набор `npm run db:seed` тоже пишется одной транзакцией (REV-199). Остальные переходы статусов атомарны за счёт условного `findOneAndUpdate`, а один MVP и одна кампания на лид — за счёт уникальных индексов (раздел 7).

**MongoDB, Redis и MinIO: у каждого своя роль.** ADR 2 (`research.md`) выбирает MongoDB для данных системы; два других хранилища держат то, что в документной базе хранить неудобно:

| Хранилище | Что хранит | Почему не MongoDB |
| --- | --- | --- |
| MongoDB 7.0 (`revamp`, Atlas `revamp_prod`) | Лиды, аудиты, MVP, кампании, события — всё, что читает оператор и что должно сохраниться | — |
| Redis 7.2 | Очереди BullMQ (`audit-queue`, `ai-gen-queue`, `deploy-queue`, `email-queue`, поиск бизнесов): задачи, их попытки и результаты поиска | Задачи живут минуты, их много раз перезаписывают и удаляют; очередь с повторами и блокировками — готовая функция BullMQ на Redis. Потеря Redis не теряет данные: лид остаётся в базе, оператор повторяет аудит (REV-202) |
| MinIO / S3 | HTML демо-страниц (`revamp-demos`, `v/<slug>/index.html` и версии), скриншоты и баннеры (`revamp-assets`) | Файлы по сотни килобайт и мегабайты, которые браузер открывает по ссылке; в документе MongoDB (лимит 16 МБ) их хранить дорого и неудобно. В базе лежат только ссылки (`fullPreviewUrl`, `storageHtmlPath`, `screenshotUrls`) |

Цена решения: база не проверяет внешние ключи, а часть полей — `Mixed` без схемы на уровне Mongoose. Поэтому там, где база не гарантирует целостность, её гарантирует код: Zod-схемы из `@revamp/validation` проверяют ответы LLM и запросы до записи, а переходы статусов лида проверяются таблицей `LEAD_TRANSITIONS` (раздел 7).

### 2.1. Нормализация в документной базе (REV-180)

Критерий «нормализация, индексы, ER-диаграмма» написан для реляционной базы. В MongoDB он выполняется так: формы нормализации применяются к коллекциям и ссылкам между ними, а каждое отступление от них — осознанная денормализация с причиной и способом держать копию верной.

1. **1НФ — атомарные значения.** Каждое поле — скаляр, типизированный вложенный документ или массив со своей схемой Mongoose. Списков через запятую нет. Поля `Mixed` проверяются Zod-схемой до записи (раздел 4.6), так что и у них есть фиксированная структура.
2. **2НФ и 3НФ — один ключ и одна сущность.** У каждой коллекции простой ключ `_id`, частичных зависимостей от составного ключа нет. Факты о другой сущности не повторяются, на неё ссылаются полем `ObjectId` с `ref` (раздел 7): студия — `tenantId`, бизнес — `businessId`, аудит — `auditId` и т. д.
3. **Встраивать или ссылаться.** Данные встраиваются, когда их читают только вместе с родителем и их объём ограничен: отчёт аудита (оценки, нарушения axe, контакты — раздел 2), подтверждение и превью заявки владельца, `contactHold` бизнеса. Отдельная коллекция со ссылкой — когда данные растут без границы (`analyticsevents`), имеют свой жизненный цикл (`emailcampaigns`, `mvpprojects`, `lotreservations`) или общие для всех студий (`businesses`, `audits`, `lots`).
4. **Осознанные денормализации:**

| Копия | Откуда | Зачем | Как держится верной |
| --- | --- | --- | --- |
| `Lead.businessName`, `domain`, `niche`, `city` | `Business` | Взгляд студии на бизнес не меняется, когда общий бизнес обновляет другая студия; список лидов фильтруется и сортируется без `$lookup` | Пишутся при добавлении лида в одной транзакции с бизнесом (`addLeadToBusiness`); расхождение после — намеренное |
| `Lot.niche`, `city` | `Business` | Замаскированная витрина (`listMaskedLots`) группирует лоты по нише и городу без соединения | Копируются при создании лота; лот не меняет бизнес |
| `Business.contactHold` | Действующее `ContactRight` | Одна проверка «занят ли бизнес» при добавлении лида и одобрении вместо поиска по истории прав | Пишется и снимается в той же транзакции, что и право (`grantContactRight`, `endContactRight`) |
| `tenantId` у `MvpProject`, `EmailCampaign`, `AnalyticsEvent` | `Lead.tenantId` | Изоляция студий (REV-209) одним фильтром, без чтения лида | Копирует код, который создаёт документ (packages/db AGENTS); `checkTenantLinks` находит расхождения |
| `LotReservation.businessId`, `auditId`, `LedgerEntry.lotId`, `RightRefund.lotId`, `businessId` | Лот и удержание | Журнал платежей и возвраты остаются читаемыми, даже когда лот снят | Пишутся один раз при создании и не меняются (записи журнала только добавляются) |

**Журнал платежей остаётся в MongoDB.** Отдельная реляционная база для `ledgerentries` не добавляется. Журнал только дополняется, и каждая запись пишется в той же транзакции MongoDB, что и изменение состояния, которое она фиксирует: удержание и оплата (REV-234), возврат (REV-235), частичный возврат (REV-258). От повторной записи защищают уникальные индексы `stripeEventId`, `{ reservationId, type }` и `partial_refund_once` (раздел 6). Вторая база потребовала бы согласовать две записи без общей транзакции, то есть создала бы ту проблему целостности, которой у текущего решения нет.

## 3. Модель данных

База `revamp` содержит двадцать одну коллекцию: пять про лиды, две общие (`businesses`, REV-208, и `lots`, REV-232), две про реестр контактов (`contactrights`, `suppressedaddresses`, REV-224), одна про интересы студий (`interests`, REV-236), три про покупку лота (`lotreservations`, `ledgerentries`, REV-234, и `rightrefunds`, REV-258), одна про сканирования платформы (`platformscans`, REV-237), две про заявки владельцев (`ownerrequests`, REV-254, и `platformemails`, REV-255) четыре про аккаунты (REV-206, REV-207) и одна служебная — журнал миграций `schemamigrations` (REV-276). Корень модели — `Lead` (бизнес — потенциальный клиент); остальные коллекции ссылаются на него полем `leadId` (тип `ObjectId`). Схемы определены один раз в `packages/db`, а API и воркеры только реэкспортируют их (REV-48).

| Коллекция (Mongo) | Модель | Что хранит | Почему отдельная коллекция |
| --- | --- | --- | --- |
| `leads` | `Lead` | Преследование бизнеса одной студией: копии полей бизнеса, контакты, статус воронки, общий балл, `tenantId` и `businessId` (REV-208) | Корень агрегата студии, на него ссылаются остальные коллекции лида |
| `businesses` | `Business` | Компания и её сайт, один на канонический домен, общий для всех студий (REV-208) | Аудит считается один раз на бизнес, а не на студию |
| `audits` | `Audit` | Отчёт аудита сайта | Большой документ (нарушения axe); без уникальности по `leadId`, последний аудит берётся по `createdAt` |
| `mvpprojects` | `MvpProject` | Опубликованная демо-страница, тема, версии, проверки | Весит много (поле `page` — HTML); один на лид |
| `emailcampaigns` | `EmailCampaign` | Письмо, одобрение оператора, статус отправки, метрики | Свой жизненный цикл; одна на лид |
| `analyticsevents` | `AnalyticsEvent` | Открытия, клики, время на демо, отписки | Растут без границы, поэтому не встроены в лид |
| `contactrights` | `ContactRight` | Право студии связаться с бизнесом на срок, с периодом охлаждения после (REV-224) | Общий реестр всех студий; история прав не теряется, а действующее держит бизнес (`businesses.contactHold`) |
| `suppressedaddresses` | `SuppressedAddress` | SHA-256 адресов, отказавшихся от писем (REV-224) | Блок-лист для всех студий без открытых адресов |
| `lots` | `Lot` | Лот: цена и полоса аудита одного бизнеса, который платформа предлагает студиям (REV-232) | Принадлежит платформе, а не студии; свой жизненный цикл `DRAFT` → `OPEN` → `RESERVED` → `SOLD` / `WITHDRAWN`; не больше одного живого лота на бизнес |
| `lotreservations` | `LotReservation` | Короткое удержание открытого лота студией, пока она платит (REV-234) | Принадлежит студии; свой жизненный цикл `PENDING` → `SUCCEEDED` / `EXPIRED` / `CANCELED` → `REFUNDING` → `REFUNDED`; не больше одного `PENDING` на лот |
| `ledgerentries` | `LedgerEntry` | Журнал платёжных событий, только на добавление (REV-234) | Запись не меняется и не удаляется; повторное событие Stripe ничего не пишет |
| `rightrefunds` | `RightRefund` | Возврат неиспользованной части купленного права, которое закончилось раньше срока (REV-258) | Принадлежит студии-покупателю (`tenantId`); одна запись на право; Stripe вызывает воркер после коммита, не транзакция |
| `platformscans` | `PlatformScan` | Сканирование платформой одной ниши в одном городе: поиск бизнесов, платформенные аудиты, лоты (REV-237) | Принадлежит платформе (`tenantId` нет); свой жизненный цикл `QUEUED` → `RUNNING` → `DONE` / `FAILED`; не больше одного активного сканирования на область |
| `ownerrequests` | `OwnerRequest` | Заявка владельца бизнеса на проверку своего сайта (E4, REV-254) | Принадлежит платформе (`tenantId` нет); ссылка по хэшу токена; живёт 30 дней |
| `platformemails` | `PlatformEmail` | Письмо платформы (подтверждение адреса владельца), записанное вместо отправки (REV-255) | Принадлежит платформе; всегда `deliveryMode: SIMULATED`; видно только администратору платформы |
| `schemamigrations` | `SchemaMigration` | Какие миграции реестра уже применены и каким релизом (REV-276) | Служебная; пишет только шаг миграций при выкатке (`runMigrations`) |
| `interests` | `Interest` | Личный интерес студии к нише и городу (REV-236) | Принадлежит студии (`tenantId`); не даёт ни права, ни приоритета, ни лота, а платформа видит только счёт студий |
| `organizations` | `Organization` | Студия (арендатор) | Корень аккаунтов (REV-206) |
| `users` | `User` | Пользователь: e-mail, хэш пароля | Один аккаунт на e-mail на всю платформу, студий может быть несколько |
| `memberships` | `Membership` | Членство пользователя в студии с ролью | Связь «многие ко многим» между `users` и `organizations` |
| `invitations` | `Invitation` | Приглашение в студию на адрес с ролью (REV-207) | Свой срок жизни (7 дней) и одноразовое использование; хранит только хэш токена |

**Связи** (все — по ссылке на `_id`, без проверки внешнего ключа на стороне базы):

- `Lead` 1 — N `Audit` (`Audit.leadId`): повторный аудит добавляет новый документ. У платформенного аудита (REV-232) `leadId` нет: его держит только `Audit.businessId`.
- `Organization` 1 — N `LotReservation` (`LotReservation.tenantId`); `Lot` 1 — N `LotReservation` (`lotId`, `PENDING` не больше одной); `LotReservation.leadId` / `rightId` указывают на лид и право, выданные после оплаты.
- `LotReservation` 1 — N `LedgerEntry` (`reservationId`); `LedgerEntry.lotId` и `tenantId` повторяют лот и студию.
- `PlatformScan` принадлежит платформе и ни на что не ссылается по `_id`: область задают `niche` и `cityKey`; его задача `platform-audit` несёт `scanId`, а лоты и аудиты не хранят ссылки на сканирование.
- `Organization` 1 — N `Interest` (`Interest.tenantId`, не больше 50 на студию); `Interest.createdBy` указывает на пользователя, добавившего интерес.
- `Business` 1 — N `Lot` (`Lot.businessId`, живой лот не больше одного); `Lot.auditId` указывает на `COMPLETED`-аудит, по которому назначена цена.
- `Lead` 1 — 0..1 `MvpProject` (`MvpProject.leadId`, уникальный индекс, REV-201); `MvpProject.auditId` указывает на аудит, по которому он создан.
- `Lead` 1 — 0..1 `EmailCampaign` (`EmailCampaign.leadId`, уникальный индекс, REV-201); необязательные `auditId` и `mvpProjectId`.
- `Lead`, `EmailCampaign`, `MvpProject` 1 — N `AnalyticsEvent` (все три поля необязательны: событие с неизвестным токеном тоже записывается).

**Встроенные документы** — те данные, которые читаются только вместе с родителем и не растут без границы: `Audit.scores`, `webVitals`, `standardsChecks`, `a11ySummary`, `designCritique`, `extractedBrandTokens`, `screenshotUrls`; `EmailCampaign.metrics` (счётчики открытий и кликов). Сложные и часто меняющиеся структуры (`axeViolations`, `extractedContent`, `siteEra`, `MvpProject.theme`, `versions`) хранятся как `Mixed` и проверяются Zod-схемами в коде.

Не в базе: результаты поиска бизнесов (Redis, задача BullMQ), файлы демо-страниц и скриншоты (MinIO / S3, в базе только ссылки). Аккаунты (REV-206): `organizations`, `users`, `memberships`. Роли `owner`, `operator`, `viewer` и приглашения реализованы в REV-207. Данные лидов от организации пока не отбираются (REV-209): вошедший пользователь видит все лиды.

## 4. Словарь данных

Словарь собран из схем Mongoose в `packages/db/src/models`. «Обяз.» — поле `required` в схеме; «ПДн» — поле содержит персональные данные (раздел 11). Во всех коллекциях есть `_id` (`ObjectId`, первичный ключ) и `createdAt` / `updatedAt` (`Date`, ставит Mongoose).

### 4.1. `leads` — лид (бизнес)

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `businessName` | String | да |  | Название бизнеса, до 100 знаков |
| `originalUrl` | String | да |  | Адрес текущего сайта |
| `domain` | String | да |  | Домен в нижнем регистре, ключ поиска дублей |
| `tenantId` | ObjectId → `organizations` |  |  | Студия, которой принадлежит лид (REV-208); API отдаёт студии только её лидов (REV-209); у лидов, созданных до студий, нет, пока `npm run migrate:tenants` не назначил её; индексы `{ tenantId, onePageBrochure, createdAt }` (список студии) и `{ tenantId, status }` (фильтры) |
| `businessId` | ObjectId → `businesses` |  |  | Общий бизнес сайта (REV-208); нет, пока `npm run migrate:businesses` не прошёл; вместе с `tenantId` частичный уникальный индекс: студия имеет не больше одного лида на бизнес |
| `niche` | String (enum) |  |  | `dental`, `auto`, `legal`, `beauty`, `construction`, `medical`, `restaurant`, `fitness`, `real_estate`, `other`; по умолчанию `other` |
| `city` | String |  |  | Город, до 100 знаков |
| `contactEmail` | String |  | ✔ | E-mail бизнеса, нижний регистр; оператор даёт его или аудит берёт с сайта |
| `contactPhone` | String |  | ✔ | Телефон как на сайте, до 30 знаков |
| `phoneE164` | String |  | ✔ | Телефон в формате E.164, для поиска уже импортированных бизнесов (REV-35) |
| `ownerName` | String |  | ✔ | Имя владельца, до 100 знаков |
| `source` | String (enum) |  |  | Откуда лид: `manual`, `osm`, `google` |
| `externalId` | String |  |  | Идентификатор у картографического провайдера |
| `operatorLocale` | String (enum) |  |  | Язык дашборда оператора: `en`, `ru`, `be`, `pl`, `lt` |
| `status` | String (enum) |  |  | Статус воронки, 13 значений (раздел 7); по умолчанию `QUEUED` |
| `totalScore` | Number |  |  | Общий балл аудита, 0–100 |
| `tags` | [String] |  |  | Метки, по умолчанию пустой массив |
| `previewUrl`, `comparisonBannerUrl` | String |  |  | Ссылки на демо-страницу и баннер «до / после» |
| `mvpGeneratedAt` | Date |  |  | Когда сгенерирована демо-страница |
| `generationError`, `generationFailure`, `auditError` | String / Mixed |  |  | Причина последней ошибки генерации или аудита для оператора |
| `ownerRequestId`, `ownerConsentedAt`, `ownerConsentEmail` | ObjectId → `ownerrequests` / Date / String |  | ✔ (`ownerConsentEmail`) | Согласие владельца (REV-257): заявка, время согласия и подтверждённый адрес в нижнем регистре, до 254 знаков. Проставляются только лиду студии, которая держит право (купила `INBOUND`-лот или уже держала право, когда владелец согласился); лиду другой студии никогда. `contactEmail` держателя согласием не заменяется, у покупателя `INBOUND`-лота он равен подтверждённому адресу |
| `countryCode` | String |  |  | Страна лида, ISO 3166-1 alpha-2 в верхнем регистре (REV-298). Детерминированно: страна листинга или области поиска OSM, адрес листинга, адрес из аудита, ccTLD домена; моделью никогда. Старые лиды заполняет `backfill:lead-countries` (`--apply`) |
| `outreachDraft` | вложенный объект |  |  | Сохранённый черновик письма, пока лид ждёт одобрения (REV-196); после одобрения `PUT /outreach/:id/draft` отвечает `409` |
| `outreachDraft.subject` | String |  |  | Тема, до 300 знаков (API требует 1–300) |
| `outreachDraft.preheader` | String |  |  | Текст превью во входящих, до 300 знаков |
| `outreachDraft.body` | String |  |  | Тело простым текстом, до 20000 знаков (API требует непустое) |
| `outreachDraft.savedAt` | Date | да |  | Когда черновик сохранён |
| `outreachError` | вложенный объект |  |  | Почему отправка остановлена и лид вернулся на проверку (REV-226): `code` (`CONTACT_RIGHT_EXPIRED` — право закончилось, REV-226; `CONTACT_OPTED_OUT` — адрес получателя отказался, REV-227), `message` (до 500 знаков), `at`. Строит и проверяет `LeadOutreachErrorSchema` воркер, пишет `revertOutreachApproval` с валидаторами модели; следующее одобрение стирает |
| `siteComplexity` | String (enum) |  |  | Класс сложности сайта по последнему аудиту |
| `offer` | Mixed |  |  | Вид предложения (REV-124): `kind` (`redesign` \| `standards`), `reasons` (`complexity:<причина>` или `forced`), `decidedAt`, у `standards` — `standards` (проверки, проваленные, исправления с фрагментами `<head>`, баллы до/после). Нет у лидов до REV-124 (читается как редизайн) |
| `onePageBrochure` | Boolean |  |  | Сайт-визитка из одной страницы; такие лиды в списке первые |

### 4.2. `audits` — отчёт аудита

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `leadId` | ObjectId → `leads` |  |  | Внешний ключ на лида, который запустил аудит. Нет у платформенного аудита (REV-232): его запросил администратор платформы для бизнеса, которого ещё не добавила ни одна студия. Позже Add lead студии берёт такой `COMPLETED`-аудит без второго, но только если у бизнеса нет невыпущенного лота (REV-237): иначе лид получает собственный аудит, чтобы ничто не выдало, что бизнес проверен до выпуска |
| `businessId` | ObjectId → `businesses` |  |  | Общий бизнес, который измерил аудит (REV-208): `COMPLETED`-аудит читают лиды всех студий этого бизнеса |
| `status` | String (enum) |  |  | `QUEUED`, `PROCESSING`, `COMPLETED`, `FAILED`; по умолчанию `QUEUED` |
| `scores` | вложенный объект |  |  | `total`, `design`, `accessibility`, `performance`, `standards`, каждое 0–100; `total` по умолчанию 0; неизмеренная сторона не заполняется заглушкой (REV-100) |
| `webVitals` | вложенный объект |  |  | `lcp`, `cls`, измерены в браузере |
| `standardsChecks` | вложенный объект |  |  | Восемь проверок стандартов, все Boolean: `https`, `viewport`, `title`, `favicon`, `structuredData`, `openGraph` обязательны; `metaDescription` и `singleH1` необязательны (их нет у аудитов до REV-118, дашборд показывает «не проверено»). Весь объект отсутствует, если стандарты не удалось прочитать |
| `a11ySummary` | вложенный объект |  |  | `violationsCount`, `contrastIssuesCount`, `missingAltCount` (Number) и массив `criticalViolations` (по умолчанию пустой): `id`, `description`, `selector` обязательны, `impact` — `minor`, `moderate`, `serious` или `critical` |
| `axeViolations` | Mixed |  |  | Нарушения axe-core, обрезанные воркером |
| `measurementErrors` | [объект] |  |  | Какие измерения не удались и почему: `measurement` (`performance`, `accessibility`, `standards`, `design`) и `message`, оба обязательны. Значение такого измерения не сохраняется (REV-100) |
| `designCritique` | вложенный объект |  |  | Критика дизайна от Vision-модели, проверена `DesignCritiqueOutputSchema` до записи: `visualHierarchyRating`, `mobileFriendlinessRating` (0–100 по Zod; в схеме по умолчанию 0), `primaryCtaFound` (Boolean, по умолчанию `false`), `datedDesignFactors` (до 5 строк), `criticalFlaws` (ровно 3: `title`, `impact`, `recommendation`), `quickWins` (ровно 3 строки до 150 знаков); списки по умолчанию пустые |
| `extractedBrandTokens` | вложенный объект |  |  | `primaryColor`, `secondaryColor`, `accentColor` (hex; по умолчанию `#000000`, `#ffffff`, `#0070f3`), `fontFamilies` ([String], по умолчанию пустой), `logoUrl`, `faviconUrl` |
| `extractedContacts` | Mixed |  | ✔ | Телефоны, e-mail, адреса, найденные кодом на сайте (REV-23) |
| `extractedContent`, `extractedServices` | Mixed / [String] |  |  | Текст и услуги с сайта, язык сайта |
| `siteComplexity`, `siteEra`, `siteEraError` | Mixed / String |  |  | Сложность и «возраст» сайта, либо причина, почему не определено |
| `screenshotUrls` | вложенный объект |  |  | Ссылки в MinIO: `desktopOriginal`, `mobileOriginal` (первый экран, по умолчанию пустая строка, если снимка нет), `desktopFull`, `mobileFull` (страница целиком), `comparisonBanner` (баннер «до / после») |
| `cookieBannerHandled` | вложенный объект |  |  | Как обработан cookie-баннер: `desktop` и `mobile` (строка с результатом) |
| `aiFallbackUsed` | Boolean |  |  | Использован шаблон вместо ответа модели; по умолчанию `false` |
| `errorMessage`, `completedAt` | String / Date |  |  | Причина ошибки и время завершения |

Старые поля `lcp`, `a11yScore`, `desktopScreenshotUrl`, `mobileScreenshotUrl` есть в схеме рядом с вложенными \`webVitals\`, \`scores\` и \`screenshotUrls\`, которые описывают те же данные.

### 4.3. `mvpprojects` — демо-страница

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `tenantId` | ObjectId → `organizations` |  |  | Студия лида (REV-209): копируется с лида при записи (воркер, транзакция одобрения, засев), по ней API отбирает данные студии; индекс `{ tenantId }`; нет у записей до студий, пока не прошёл `migrate:tenants` |
| `leadId` | ObjectId → `leads` | да |  | Уникально: один MVP на лид |
| `auditId` | ObjectId → `audits` | да |  | Аудит, по которому создана страница |
| `previewSlug` | String | да |  | Уникальный адрес демо (`v/<slug>/`) |
| `fullPreviewUrl`, `storageHtmlPath` | String | да |  | Публичный адрес и путь к HTML в хранилище |
| `comparisonBannerUrl` | String |  |  | Баннер «до / после» для письма |
| `page` | String |  |  | HTML, написанный моделью, до подстановки контактов |
| `theme`, `controls`, `grounding`, `versions` | Mixed |  |  | Цвета и шрифты, правки оператора, помеченные неподтверждённые факты, версии страницы |
| `standards`, `performance`, `completenessReport` | Mixed |  |  | Проверки стандартов и метрики опубликованной страницы, сверка с данными оригинала |
| `provider`, `modelUsed`, `requestedProvider`, `requestedModel` | String |  |  | Какая модель написала страницу и что выбрал оператор |
| `isPublished` | Boolean |  |  | По умолчанию `true` |
| `generatedAt`, `editedAt`, `generationCount` | Date / Number |  |  | Когда и сколько раз страницу генерировали и правили |

### 4.4. `emailcampaigns` — письмо

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `tenantId` | ObjectId → `organizations` |  |  | Студия лида (REV-209): копируется с лида при записи (воркер, транзакция одобрения, засев), по ней API отбирает данные студии; индекс `{ tenantId }`; нет у записей до студий, пока не прошёл `migrate:tenants` |
| `leadId` | ObjectId → `leads` | да |  | Уникально: одна кампания на лид |
| `auditId`, `mvpProjectId` | ObjectId |  |  | Ссылки на аудит и MVP, на основе которых написано письмо |
| `status` | String (enum) |  |  | `DRAFT`, `NEEDS_APPROVAL`, `APPROVED`, `SCHEDULED`, `SENDING`, `DELIVERED`, `BOUNCED`, `REJECTED`, `UNSUBSCRIBED`; по умолчанию `DRAFT` |
| `senderEmail` | String | да | ✔ | Адрес отправителя студии (REV-221): при одобрении — текущий, при отправке перезаписывается адресом на момент отправки |
| `senderName` | String |  |  | Имя отправителя студии на момент отправки (REV-221) |
| `deliveryMode` | String (enum) |  |  | `SIMULATED`: доставка имитируется, письмо только сохранено (REV-221); пусто у писем до REV-221 |
| `outbox` | вложенный объект |  | ✔ | Итоговое письмо (REV-221): `from`, `to`, `subject`, `html`, `text` (строки, обязательны) и `headers` (`Map` строк, значения — `outbox.headers.$*`: `List-Unsubscribe`, `List-Unsubscribe-Post`) |
| `recipientEmail` | String | да | ✔ | Адрес получателя, нижний регистр |
| `legalBasis` | Object |  |  | Основание письма по правилу страны (REV-298): `rule` (`CONSENT_REQUIRED` / `LEGAL_PERSON_ONLY` / `LEGITIMATE_INTEREST`), `country?`, `recipientIsLegalPerson?` (подтверждение оператора для Литвы), `consentRequestId?` (заявка владельца с согласием). Пишется при одобрении, снимается при откате |
| `legalBasis.rule` | String (enum) | да |  | `CONSENT_REQUIRED`, `LEGAL_PERSON_ONLY`, `LEGITIMATE_INTEREST` |
| `legalBasis.country` | String |  |  | ISO 3166-1 alpha-2; нет, если страна лида не найдена |
| `legalBasis.recipientIsLegalPerson` | Boolean |  |  | `true`, только если правило `LEGAL_PERSON_ONLY` выполнено подтверждением оператора без согласия |
| `legalBasis.consentRequestId` | ObjectId → `ownerrequests` |  |  | Заявка владельца, чьё согласие выполнило правило |
| `subject`, `bodyHtml` | String | да |  | Тема и тело письма; без них отправка не запускается |
| `previewText`, `bodyPlainText` | String |  |  | Прехедер и текстовая версия |
| `trackingToken` | String | да |  | Уникальный токен в ссылках и пикселе отслеживания |
| `requiresManualReview` | Boolean |  |  | По умолчанию `true` (отправка только после одобрения оператора) |
| `approvedBy`, `approvedAt` | String / Date |  |  | Кто и когда одобрил |
| `scheduledAt`, `sentAt`, `bouncedAt`, `bounceReason`, `unsubscribedAt` | Date / String |  |  | Время событий отправки и причина отказа |
| `metrics` | вложенный объект |  |  | `openedAt`, `openCount`, `clickedAt`, `clickCount`, `demoVisitCount`, `totalDwellTimeSeconds`; счётчики начинаются с 0 |

### 4.5. `analyticsevents` — события отслеживания

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `tenantId` | ObjectId → `organizations` |  |  | Студия лида (REV-209): копируется с лида при записи (воркер, транзакция одобрения, засев), по ней API отбирает данные студии; индекс `{ tenantId }`; нет у записей до студий, пока не прошёл `migrate:tenants` |
| `leadId`, `campaignId`, `mvpProjectId` | ObjectId |  |  | Ссылки на `leads`, `emailcampaigns`, `mvpprojects`; могут быть пустыми |
| `trackingToken` | String |  |  | Токен письма, из которого пришло событие |
| `eventType` | String (enum) | да |  | `open`, `click`, `pageview`, `dwell_time`, `cta_click`, `booking_intent`, `scroll_depth`, `token_usage`, `unsubscribe` |
| `dwellTimeSeconds` | Number |  |  | Время на демо, ≥ 0, по умолчанию 0 |
| `scrollDepthPercent` | Number |  |  | Глубина прокрутки, 0–100 |
| `ipHash` | String |  | ✔ (хэш) | HMAC-SHA256 от IP с ключом, выведенным из `JWT_SECRET` (REV-296), 32 символа; сырой IP не хранится |
| `userAgent` | String |  | ✔ | Заголовок браузера, хранится как есть |
| `metadata` | Mixed |  |  | Дополнительные данные события (`referer`, `destinationUrl`) |
| `timestamp` | Date |  |  | Время события, по умолчанию сейчас |

### 4.6. Поля `Mixed`: чем проверены до записи

`Schema.Types.Mixed` в Mongoose — поле без схемы на уровне базы. В проекте у каждого такого поля есть Zod-схема из `@revamp/validation`, которую код применяет там, где значение собирается, до записи в базу (REV-200); два поля оставлены свободными сознательно. Mixed выбран там, где форма меняется от тикета к тикету или где старые документы должны сохранить старые значения: схема Mongoose такие документы не отклоняет, а новые записи проверяет код.

| Поле | Проверено до записи | Где |
| --- | --- | --- |
| `Audit.siteComplexity` | `SiteComplexitySchema` | `classifySiteComplexity` (`site-complexity.service.ts`) |
| `Audit.siteEra` | `SiteEraSchema` | `readSiteEra` (`site-era.service.ts`) |
| `Audit.extractedContacts` | `ExtractedContactsSchema` | Сборщик бренда (`brand-extractor.service.ts`): поле, которое не проходит схему, отбрасывается с предупреждением, аудит не падает |
| `Audit.extractedContent` | `SiteContentSchema` | Там же |
| `Audit.axeViolations` | **Свободное поле.** Сырой отчёт axe-core: форма задаётся сторонней библиотекой, база хранит его только для показа оператору; сводка, по которой дашборд показывает число нарушений, лежит в типизированном `a11ySummary` | `axe.service.ts` |
| `Lead.offer` | `LeadOfferSchema` | Воркер `ai-gen-queue` (предложение по стандартам) и воркер `deploy-queue` (редизайн), REV-124 |
| `OwnerRequest.preview.standards` | `StandardsOfferSchema` | Воркер `owner-preview-queue` (сложный сайт владельца), REV-302 |
| `Lead.generationFailure` | `MvpRenderFailureSchema` | `handleGenerationFailure`: несовпадающее значение не пишется, лид всё равно возвращается в прежний статус |
| `MvpProject.theme` | `MvpThemeSchema` | `checkMvpPage`: страница с недопустимой темой отклоняется как ошибка `page:theme` |
| `MvpProject.controls` | `UpdateMvpTokensSchema` | `PATCH /mvp/:id/tokens` (валидация тела запроса) |
| `MvpProject.grounding` | `MvpGroundingFlagSchema` | `checkMvpGrounding` |
| `MvpProject.versions` | `MvpPageVersionSchema` | `pageVersionEntry` (воркеры публикации и правок) |
| `MvpProject.standards` | `MvpStandardsSchema` | `checkMvpStandards` |
| `MvpProject.performance` | `MvpPerformanceSchema` | `measureMvpPerformance` |
| `MvpProject.completenessReport` | `MvpCompletenessReportSchema` | `mvpCompletenessService` |
| `AnalyticsEvent.metadata` | **Свободное поле.** Небольшой контекст события (`referer`, `destinationUrl`, метка кнопки); код его не читает обратно как структуру, а форма различается по типу события | `tracking.service.ts` |

Аудиты, записанные до REV-200, могут хранить `null` вместо отсутствующих необязательных полей в `extractedContacts` и `extractedContent` (MongoDB сохраняет `undefined` как `null`); новые записи хранят только заданные поля, код чтения понимает оба варианта.

### 4.7. Ожидания к качеству данных

| Коллекция | Правило | Чем обеспечено |
| --- | --- | --- |
| `leads` | `domain`, `contactEmail` в нижнем регистре и без пробелов по краям; `domain` нормализован для поиска дублей | `lowercase` и `trim` в схеме, `normalizeDomain` при добавлении (REV-35) |
| `leads` | Контакты только настоящие: оператор вводит их сам или аудит находит на сайте кодом; модель контакты не пишет, код не придумывает | REV-23, REV-45; модель MVP видит только плейсхолдеры |
| `leads` | `status` — только из таблицы `LEAD_TRANSITIONS` | Атомарный фильтр по исходному статусу (раздел 7) |
| `audits` | Баллы 0–100; общий балл считается только по измеренным сторонам | `min`/`max` в схеме, `scoring.service.ts` |
| `audits` | Неудавшееся измерение не заменяется заглушкой: значения нет, причина в `measurementErrors`; шаблонная критика дизайна сохраняется для чтения, но не оценивается | REV-100, REV-101 |
| `audits` | Метрики (LCP, CLS, нарушения axe, стандарты) считает код в браузере, не модель | AGENTS.md §3.2.2 |
| `mvpprojects` | В странице нет литеральных контактов и чужих картинок; язык страницы — язык сайта; цифры и имена, которых нет в исходном тексте, помечены для оператора (`grounding`) | `checkMvpPage`, `checkMvpGrounding` |
| `mvpprojects` | Не больше `MVP_MAX_VERSIONS` версий, номера не повторяются; каждая версия проходит `MvpPageVersionSchema` | `$slice` при записи; номер — `max(n) + 1`, задачи правок выполняются по одной (`concurrency: 1`); `pageVersionEntry` проверяет форму записи |
| `emailcampaigns` | Письмо уходит только после одобрения оператора; адрес получателя проверяется MX-запросом перед отправкой | HITL (REV-16), `mx.validator.ts` |
| `emailcampaigns` | Счётчики `metrics` начинаются с 0 и только растут | Значения по умолчанию в схеме; трекинг только увеличивает их (`tracking.service.ts`) |
| `analyticsevents` | IP хранится только как HMAC с секретным ключом (REV-296); `scrollDepthPercent` 0–100, `dwellTimeSeconds` ≥ 0 | `hashClientIp`, `min`/`max` в схеме |

Словарь сверяется со схемами командой `npm run docs:check-dictionary` (репозиторий revamp-dev): она перечисляет все поля моделей `@revamp/db`, включая вложенные, и выходит с ошибкой, если какое-то поле не упомянуто в разделе своей коллекции.

### 4.12. `businesses` — общий бизнес сайта (REV-208)

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `domain` | String | да |  | Канонический домен (`normalizeDomain`), нижний регистр, уникален: один бизнес на сайт для всех студий |
| `originalUrl` | String | да |  | Адрес сайта, как его впервые добавили |
| `businessName` | String | да |  | Название, до 100 знаков |
| `niche` | String (enum) |  |  | Те же значения, что у `leads.niche`; по умолчанию `other` |
| `city` | String |  |  | Город, до 100 знаков |
| `contactHold` | вложенный объект |  |  | Действующее или последнее право на контакт (REV-224): `rightId` (→ `contactrights`), `tenantId` (студия-держатель), `expiresAt` (конец права), `cooldownUntil` (конец охлаждения). Пишется только `grantContactRight` сравнением-и-заменой: новое право — только если удержания нет или `cooldownUntil <= now` и бизнес не отказался; так у бизнеса не больше одного права при любой гонке |
| `optedOutAt` | Date |  |  | Когда бизнес отказался от писем (REV-224, REV-227): блокирует все студии, новое право не выдаётся |

### 4.13. `contactrights` — право на контакт (REV-224)

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `tenantId` | ObjectId → `organizations` | да |  | Студия, которая держит право |
| `businessId` | ObjectId → `businesses` | да |  | Бизнес, с которым можно связаться |
| `leadId` | ObjectId → `leads` | да |  | Лид студии, для которого выдано право |
| `source` | String (enum) | да |  | `ADD_LEAD` (добавление лида, REV-225), `PURCHASE` (оплата, E3), `MIGRATION` (существующие лиды и демо-данные), `INBOUND` (покупка лота, созданного по согласию владельца, REV-257); `PURCHASE` и `INBOUND` вместе считаются в пределе `MAX_PURCHASED_RIGHTS_PER_STUDIO` |
| `grantedAt`, `expiresAt` | Date | да |  | Действует при `grantedAt <= now < expiresAt` и без `endedAt`; срок — `CONTACT_RIGHT_DAYS` (14 дней) |
| `cooldownUntil` | Date | да |  | `expiresAt` + `CONTACT_COOLDOWN_DAYS` (30 дней); до этой даты ни одна студия, включая бывшего держателя, не получит новое право |
| `endedAt`, `endReason` | Date / String (enum) |  |  | Досрочное окончание (`opted_out`, REV-227); охлаждение начинается с `endedAt` |
| `ownerRequestId` | ObjectId → `ownerrequests` |  |  | Согласие владельца, под которым выдано право (`INBOUND`) или к которому привязано право держателя (REV-257); у права, к которому уже привязано согласие, первое остаётся |

### 4.14. `suppressedaddresses` — отказавшиеся адреса (REV-224)

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `hash` | String | да |  | SHA-256 адреса после `trim().toLowerCase()` (`hashAddress`), 64 шестнадцатеричных знака, уникален. Открытый адрес не хранится; право не выдаётся лиду, чей контактный адрес в списке, под любым бизнесом |

### 4.15. `lots` — лот платформы (REV-232)

Цена и полоса приходят из `priceFromAudit` (spec §3.7, REV-231), а не из модели. Лот принадлежит платформе: поля `tenantId` у него нет, доступ только через маршруты `/admin`.

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `businessId` | ObjectId → `businesses` | да |  | Бизнес, который предлагается |
| `auditId` | ObjectId → `audits` | да |  | `COMPLETED`-аудит, по которому назначена цена (лида студии или платформенный) |
| `niche` | String (enum) | да |  | Те же значения, что у `businesses.niche` |
| `city` | String | да |  | Город, до 100 знаков; лот без города не создаётся |
| `priceCents` | Number | да |  | Цена по аудиту на момент создания лота в минимальных единицах валюты, не меньше 0; не меняется. Текущая цена `OPEN`-лота считается при чтении (spec §3.9.8, REV-242) и не хранится |
| `currency` | String | да |  | Код валюты, верхний регистр |
| `band` | String (enum) | да |  | Полоса аудита `A`, `B`, `C`, `D` (`A` — самое сильное основание для редизайна); считается из `need` (`lotBandFromNeed`) |
| `need` | Number | да |  | Потребность в редизайне, от 0 до 1 |
| `priceSignals` | [объект] |  |  | Измеренные сигналы цены, по умолчанию пустой: `signal` (String), `value`, `need`, `weight` (Number), все обязательны; поддокументы без `_id` |
| `status` | String (enum) |  |  | `DRAFT`, `OPEN`, `RESERVED`, `SOLD`, `WITHDRAWN`; по умолчанию `DRAFT`. Переходы задаёт `LOT_TRANSITIONS`: `DRAFT` → `OPEN` / `WITHDRAWN`; `OPEN` → `RESERVED` / `WITHDRAWN`; `RESERVED` → `OPEN` / `SOLD` / `WITHDRAWN`; `SOLD` и `WITHDRAWN` конечные. Каждая запись статуса идёт атомарным фильтром `status: { $in: lotStatusesInto(to) }` |
| `releaseAt` | Date |  |  | Когда лот открыт студиям; администратор может задать в `POST /admin/lots/{id}/open`, иначе момент открытия |
| `withdrawnAt` | Date |  |  | Когда лот снят |
| `withdrawReason` | String (enum) |  |  | `admin` (снял администратор), `claimed_by_studio` (студия сама добавила бизнес через Add lead или импорт), `opted_out` (бизнес отказался от писем), `invalid_business` (повторная проверка сайта перед выдачей права признала бизнес недействительным, REV-235), `superseded_by_inbound` (владелец согласился на контакт, и платформенный лот заменён входящим, REV-257) |
| `origin` | String (enum) |  |  | `PLATFORM` (по умолчанию; лот без поля, созданный до REV-257, читается как платформенный) или `INBOUND` (создан по согласию владельца, REV-257): цена фиксирована (`INBOUND_LOT_PRICE_CENTS`) и не снижается, лот показывается в листинге ниже порога k и не считается в k |
| `ownerRequestId` | ObjectId → `ownerrequests` |  |  | Согласившаяся заявка владельца; обязательно для `INBOUND` |
| `live` | Boolean |  |  | `true`, пока лот может меняться (`DRAFT`, `OPEN`, `RESERVED`); снимается при `SOLD` и `WITHDRAWN`. Держит частичный уникальный индекс: не больше одного живого лота на бизнес |
| `reservation` | вложенный объект |  |  | Пока лот `RESERVED` (REV-234): `id` (→ `lotreservations`), `tenantId` (студия, которая платит), `expiresAt` (конец удержания). Снимается при любом другом переходе; из `RESERVED` лот выходит только с фильтром по `reservation.id`, поэтому закончившееся удержание не трогает лот, который уже взяла другая студия |
| `createdAt`, `updatedAt` | Date |  |  | Mongoose-метки времени |

### 4.16. `interests` — интерес студии (REV-236)

Личный список студии: «меня интересует эта ниша в этом городе». Интерес ничего не даёт (ни права на контакт, ни приоритета, ни зарезервированного лота) и ни на что не влияет; платформа читает из него только число студий на пару ниша и город (`GET /admin/demand`).

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `tenantId` | ObjectId → `organizations` | да |  | Студия, которой принадлежит интерес; доступ только через `scopeFor()` |
| `niche` | String (enum) | да |  | Те же значения, что у `businesses.niche` |
| `city` | String | да |  | Город так, как его ввела студия (после `trim`), 1–100 знаков |
| `cityKey` | String | да |  | `normalizeCityKey(city)`: NFC, без невидимых символов (`\p{Cf}`), `trim`, пробелы сжаты, нижний регистр `en`. Полного приведения регистра нет: `İstanbul`, `Straße` сохраняют форму. Город только из невидимых символов отклоняется до записи. По нему строятся уникальный индекс и подсчёт спроса |
| `createdBy` | ObjectId → `users` | да | косв. | Пользователь, добавивший интерес; наружу не отдаётся |
| `createdAt`, `updatedAt` | Date |  |  | Mongoose-метки времени |

### 4.17. `lotreservations` — удержание лота при покупке (REV-234)

Студия, нажавшая «купить», на `LOT_RESERVATION_MINUTES` (10) держит лот `RESERVED` и платит PaymentIntent в Stripe. Данные карты не хранятся нигде в базе: их вводит клиент прямо в Stripe.

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `tenantId` | ObjectId → `organizations` | да |  | Студия-покупатель; доступ только через `scopeFor()` |
| `lotId` | ObjectId → `lots` | да |  | Удерживаемый лот |
| `businessId` | ObjectId → `businesses` | да |  | Бизнес лота (копия на момент покупки) |
| `auditId` | ObjectId → `audits` | да |  | Аудит лота; из него при оплате создаётся лид |
| `userId` | ObjectId → `users` | да | косв. | Пользователь, который начал покупку |
| `amountCents` | Number | да |  | Списанная цена лота (текущая на момент резервирования, REV-242) в минимальных единицах, не меньше 0; оплата с другой суммой возвращается |
| `currency` | String | да |  | Код валюты, верхний регистр; другая валюта оплаты тоже возвращается |
| `status` | String (enum) |  |  | `PENDING`, `PAID`, `SUCCEEDED`, `EXPIRED`, `CANCELED`, `REFUNDING`, `REFUNDED`; по умолчанию `PENDING`. `PAID` (REV-235) — оплата пришла, сайт бизнеса перепроверяется, право ещё не выдано; такое удержание не истекает и само держит лот `RESERVED`. Переходы — `RESERVATION_TRANSITIONS`: `PENDING` → `PAID` / `EXPIRED` / `CANCELED` / `REFUNDING`; `PAID` → `SUCCEEDED` / `REFUNDING`; `EXPIRED` и `CANCELED` → `REFUNDING`; `REFUNDING` → `REFUNDED`; `SUCCEEDED` и `REFUNDED` конечные. Каждая запись — сравнение-и-замена по `status` |
| `paymentIntentId` | String |  |  | Идентификатор PaymentIntent в Stripe; пишется один раз после его создания, уникален. Клиентский секрет не хранится и не логируется |
| `expiresAt` | Date | да |  | Конец удержания |
| `leadId` | ObjectId → `leads` |  |  | Лид студии, созданный или найденный при успешной оплате |
| `rightId` | ObjectId → `contactrights` |  |  | Право на контакт (`source: PURCHASE`), выданное при оплате |
| `refundReason` | String (enum) |  |  | Почему оплата возвращена, а право не выдано: `expired`, `canceled`, `lot_unavailable`, `right_refused`, `opted_out`, `invalid_business` (повторная проверка признала бизнес недействительным), `verification_failed` (проверка не смогла завершиться: деньги не остаются без права, лот возвращается в продажу) |
| `paidAt` | Date |  |  | Когда пришла оплата (`PENDING` → `PAID`, REV-235); по нему подмёт находит `PAID`-удержание, у которого пропала задача проверки |
| `invalidReason` | String (enum) |  |  | Почему проверка признала бизнес недействительным: `unreachable` (сайт не отвечает до последней попытки), `closed` (404 или 410), `redesigned` (сайт уже переделан), `blocked` (хост заблокирован). Нет у `verification_failed` |
| `mvpQueued` | Boolean |  |  | Только после покупки: поставлена ли задача генерации MVP (`false` — у лида статус, который генератор не берёт, или постановка не удалась) |
| `createdAt`, `updatedAt` | Date |  |  | Mongoose-метки времени |

### 4.18. `ledgerentries` — журнал платежей (REV-234)

Только добавление: хуки Mongoose запрещают любое обновление и удаление (`LedgerAppendOnlyError`), единственный писатель — `appendLedgerEntry`, а статический тест `ledger-static.spec.ts` падает на любом другом вызове. Защиты на уровне ролей MongoDB нет: у пользователя приложения такой возможности нет.

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `tenantId` | ObjectId → `organizations` | да |  | Студия, чей платёж |
| `reservationId` | ObjectId → `lotreservations` | да |  | Удержание, к которому относится событие |
| `lotId` | ObjectId → `lots` | да |  | Лот |
| `type` | String (enum) | да |  | `PAYMENT_CREATED`, `PAYMENT_SUCCEEDED`, `PAYMENT_FAILED`, `PAYMENT_CANCELED`, `REFUND_CREATED`, `REFUND_SUCCEEDED`, `REFUND_FAILED` (Stripe сообщил, что возврат не прошёл; удержание остаётся `REFUNDING`), `BUSINESS_INVALID` (повторная проверка признала бизнес недействительным, REV-235; одна запись на удержание), `PARTIAL_REFUND_CREATED`, `PARTIAL_REFUND_SUCCEEDED`, `PARTIAL_REFUND_FAILED` (частичный возврат неиспользованной части права, REV-258; в `reason` у `CREATED` причина окончания права, у `FAILED` код провала; удержание остаётся `SUCCEEDED`, по одной записи каждого типа на удержание), `REFUND_RETRY_CREATED` (повтор полного возврата после `REFUND_FAILED`, REV-241; с `attempt`) |
| `amountCents` | Number | да |  | Сумма события, не меньше 0 |
| `currency` | String | да |  | Код валюты, верхний регистр |
| `paymentIntentId` | String |  |  | PaymentIntent Stripe |
| `refundId` | String |  |  | Возврат Stripe, для событий возврата |
| `stripeEventId` | String |  |  | Идентификатор события Stripe: уникален, повторное событие ничего не пишет |
| `attempt` | Number |  |  | REV-241: номер повтора полного возврата, целое 1–3; есть у `REFUND_RETRY_CREATED` и у `REFUND_FAILED`, который воркер пишет, когда Stripe отказал в повторе (тогда в `reason` код ошибки Stripe). У `REFUND_FAILED` из вебхука его нет |
| `reason` | String |  |  | Причина или пояснение, до 300 знаков |
| `createdAt` | Date |  |  | Время записи; `updatedAt` нет |

### 4.19. `platformscans` — сканирование платформой (REV-237)

Платформа сканирует нишу и город, когда достаточно разных студий отметили интерес к ним (`SCAN_DEMAND_THRESHOLD`, 3) или когда запросил администратор. Поля `tenantId` нет: доступ только через маршруты `/admin`, студия сканирования не видит.

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `niche` | String (enum) | да |  | Те же значения, что у `businesses.niche` |
| `city` | String | да |  | Город для показа (так, как его впервые назвали), до 100 знаков |
| `cityKey` | String | да |  | `normalizeCityKey(city)`; по нему работают индекс одного активного сканирования и окно повтора |
| `trigger` | String (enum) | да |  | `demand` (набрался порог спроса) или `admin` (запросил администратор платформы) |
| `requestedBy` | ObjectId → `users` |  | косв. | Администратор, запросивший сканирование (`trigger: admin`) |
| `demandStudios` | Number |  |  | Сколько разных студий хотели эту область в момент запуска (`trigger: demand`), не меньше 0; названий студий нет |
| `status` | String (enum) |  |  | `QUEUED`, `RUNNING`, `DONE`, `FAILED`; по умолчанию `QUEUED`. Переходы — `SCAN_TRANSITIONS`: `QUEUED` → `RUNNING` / `FAILED`; `RUNNING` → `DONE` / `FAILED`; `DONE` и `FAILED` конечные. Каждая запись — сравнение-и-замена по статусу |
| `counts` | вложенный объект |  |  | Счётчики, все Number, по умолчанию 0: `found` (найдено), `eligible` (подошло), `audited` (поставлено платформенных аудитов), `skipped` (пропущено), `lots` (лотов сделано) |
| `error` | String |  |  | Причина провала, до 500 знаков |
| `startedAt`, `finishedAt` | Date |  |  | Когда воркер взял сканирование и когда оно закончилось |
| `createdAt`, `updatedAt` | Date |  |  | Mongoose-метки времени |

### 4.20. `ownerrequests` — заявка владельца (REV-254)

Владелец бизнеса проверяет свой сайт на публичной странице без аккаунта (E4). Поля `tenantId` нет: студии заявок не видят, а публичный ответ не говорит о студиях ничего.

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `businessId` | ObjectId → `businesses` | да |  | Бизнес по домену сайта |
| `auditId` | ObjectId → `audits` | да |  | Платформенный аудит заявки: прежний аудит заявки владельца этого бизнеса или новый (аудит лида студии не берётся) |
| `domain`, `niche`, `city` | String | да |  | Копии для показа владельцу; город до 100 знаков |
| `status` | String (enum) |  |  | `AUDITING`, `AUDITED`, `CONFIRMATION_SENT`, `CONFIRMED`, `CONSENTED`, `WITHDRAWN`, `FAILED`, `EXPIRED`; по умолчанию `AUDITING`. Переходы — `OWNER_REQUEST_TRANSITIONS`; запись только атомарным фильтром `$in`. `CONSENTED` → `WITHDRAWN` (REV-258) одной транзакцией с отказом бизнеса от контакта; в `WITHDRAWN` переходят все заявки бизнеса в `CONSENTED`, не только та, чей токен предъявлен. `WITHDRAWN` конечный; прототип такой заявки больше не показывается, часовой подмёт его удаляет |
| `viewTokenHash` | String | да |  | SHA-256 токена ссылки (32 случайных байта); уникален; сам токен показывается один раз и не хранится |
| `requesterIpHash` | String | да | ✔ (хэш) | HMAC-SHA256 адреса (IPv6 по /64) с ключом из `JWT_SECRET`; перебором адресов не восстанавливается без секрета |
| `expiresAt` | Date | да |  | Конец ссылки (30 дней, `OWNER_REQUEST_REPEAT_DAYS`); после него статус `EXPIRED`, кроме `CONSENTED` |
| `confirmation` | вложенный объект |  |  | Подтверждение адреса владельца (REV-255); нет до первого запроса |
| `confirmation.email` | String |  | ✔ | Подтверждаемый адрес бизнеса в нижнем регистре и ASCII (punycode), до 254 знаков. Хранится открыто: он же адрес контакта покупателя `INBOUND`-лота (REV-257) |
| `confirmation.tokenHash` | String |  |  | SHA-256 одноразового токена подтверждения; частичный уникальный индекс; повторный запрос заменяет его |
| `confirmation.expiresAt` | Date |  |  | Срок токена (24 ч, `OWNER_CONFIRMATION_HOURS`) |
| `confirmation.sentAt` | Date |  |  | Когда письмо записано в outbox |
| `confirmation.confirmedAt` | Date |  |  | Когда адрес подтверждён; после этого токен не принимается |
| `confirmation.withdrawTokenHash` | String |  |  | SHA-256 токена отзыва согласия (32 случайных байта, REV-258); создаётся с каждым подтверждением, повторное подтверждение заменяет; частичный уникальный индекс; сырой токен есть только в письме outbox (ссылка `/check/withdraw#<токен>`), не истекает. Нет у заявок, подтверждённых до REV-258 |
| `preview` | вложенный объект |  |  | Прототип страницы для владельца (REV-256); нет до подтверждения адреса |
| `preview.status` | String (enum) | да |  | `QUEUED`, `WAITING`, `GENERATING`, `READY`, `FAILED`, `DELETED`; переходы — `OWNER_PREVIEW_TRANSITIONS`, запись только атомарным фильтром `$in` |
| `preview.attempts` | Number |  |  | Начатые генерации (не меньше 0); растёт только когда воркер берёт прототип; предел — 3 |
| `preview.queuedAt` | Date | да |  | Когда прототип поставлен в очередь (повтор обновляет) |
| `preview.startedAt` | Date |  |  | Начало последнего запуска |
| `preview.readyAt` | Date |  |  | Когда страница готова; по нему ищется готовый прототип бизнеса для повторного использования |
| `preview.waitingUntil` | Date |  |  | Пока `WAITING`: когда сбросится суточный лимит (00:00 UTC) |
| `preview.storagePath` | String |  |  | `owner-previews/<requestId>/<nonce>/index.html` в `revamp-demos`; формат проверяет схема |
| `preview.url` | String |  |  | Адрес страницы на хосте файлов; показывается владельцу только в `READY`; снимается при `DELETED` |
| `preview.kind` | String (enum) |  |  | REV-302: `standards` — вместо прототипа предложение по SEO и веб-стандартам (сайт `COMPLEX`); нет поля — прототип |
| `preview.reasons` | [String] |  |  | REV-302: причины решения `complexity:<причина>`, не больше 20 строк по 100 знаков (`OfferReasonsSchema`) |
| `preview.standards` | Mixed (`IStandardsOffer`) |  |  | REV-302: проваленные проверки, исправление к каждой, оценка до и после; проверяет `StandardsOfferSchema` в воркере; без файла и `url`, поэтому не копируется и не удаляется очисткой; при анонимизации снимается вместе с `kind` и `reasons`, прототип → `DELETED` |
| `preview.reusedFromRequestId` | ObjectId → `ownerrequests` |  |  | Заявка, чья готовая страница скопирована; в ответе не показывается |
| `preview.error` | вложенный объект |  |  | Причина провала для оператора; владелец видит только фиксированную фразу |
| `preview.error.code` | String (enum) | да |  | `not_configured`, `call_failed`, `invalid_page`, `publish_failed`, `audit_missing`, `queue_unavailable`, `stalled`, `demo_data`, `offer_invalid` (REV-302, не повторяется) |
| `preview.error.message` | String | да |  | До 300 знаков |
| `preview.error.at` | Date | да |  | Когда записан провал |
| `preview.deletedAt` | Date |  |  | Когда файл удалён из хранилища после истечения заявки |
| `consent` | вложенный объект |  |  | Явное согласие владельца на контакт одной студии (REV-257); пишется один раз вместе со статусом `CONSENTED` (атомарный фильтр `CONFIRMED`, не истекла, адрес подтверждён, `consent` ещё нет) |
| `consent.at` | Date | да |  | Момент согласия |
| `consent.textVersion` | String (enum) | да |  | Версия показанного текста: `v1`, `v2` или `v3` (REV-176: `v3` финальная, на пяти языках; `v1` и `v2` — прежние английские черновики, остаются допустимыми для сохранённых согласий; новое согласие принимается только с `v3`) |
| `consent.language` | String (enum) |  |  | Язык показанного текста (REV-176): `en`, `ru`, `be`, `pl`, `lt`; нет у согласий `v1` и `v2` (они на английском). Точный показанный текст хранится в `consent.text` |
| `consent.text` | String | да |  | Точный показанный текст с подтверждённым адресом, до 2000 знаков |
| `consent.email` | String | да | ✔ | Подтверждённый адрес в нижнем регистре, до 254 знаков; хранится открыто, пока согласие действует (срок хранения при несостоявшейся продаже решают REV-258 и REV-176) |
| `consent.source` | String (enum) | да |  | `public_check` |
| `consent.ipHash` | String | да | ✔ (хэш) | HMAC-SHA256 адреса с тем же ключом, что `requesterIpHash`; 64 hex-знака |
| `consent.liftedOptOutAt` | Date |  |  | Когда бизнес отказался от писем и согласие это сняло (прежнее `Business.optedOutAt`) |
| `consent.lotPrice` | вложенный объект | да |  | Цена и полоса входящего лота, посчитанные при согласии по аудиту заявки (`priceFromAudit`, без модели): `consent.lotPrice.amountCents` (`INBOUND_LOT_PRICE_CENTS`), `consent.lotPrice.currency`, `consent.lotPrice.need`, `consent.lotPrice.band` (`A`–`D`) и `consent.lotPrice.signals` (измеренные сигналы: `consent.lotPrice.signals.signal`, `consent.lotPrice.signals.value`, `consent.lotPrice.signals.need`, `consent.lotPrice.signals.weight`) |
| `consent.placement` | String (enum) | да |  | Что сделало согласие: `LOT_CREATED`, `LINKED_TO_RIGHT` (у студии уже есть право), `PENDING_RESERVATION` (платформенный лот оплачивается; согласие размещается, когда резерв кончится), `JOINED_INBOUND_LOT` (входящий лот бизнеса уже есть), `BLOCKED_OPTED_OUT`. Владельцу не показывается |
| `consent.placedAt` | Date |  |  | Когда размещено (нет при `PENDING_RESERVATION`) |
| `consent.withdrawnAt` | Date |  |  | Когда владелец отозвал согласие (REV-258): пишется вместе со статусом `WITHDRAWN` |
| `lotId` | ObjectId → `lots` |  |  | Входящий лот, который согласие создало или к которому присоединилось |
| `rightId` | ObjectId → `contactrights` |  |  | Право, к которому привязано согласие (держателя) или которое выдала продажа входящего лота |
| `erasedAt` | Date |  |  | Когда запрос субъекта (REV-295) стёр персональные данные заявки, которую держит действующее право или лот: адреса заменены на `erased:<SHA-256>`, прототип удалён, доказательство согласия осталось |

### 4.21. `platformemails` — письма платформы (REV-255)

Письма, которые платформа «отправила» бы сама (подтверждение адреса владельца). Доставка смоделирована: письмо только записывается, `deliveryMode` всегда `SIMULATED`. `tenantId` нет; читает только администратор платформы (`GET /admin/platform-emails`, без поля `html`).

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `kind` | String (enum) | да |  | `OWNER_CONFIRMATION` |
| `deliveryMode` | String (enum) | да |  | `SIMULATED` |
| `from`, `to`, `subject` | String | да | ✔ (`to`) | Отправитель платформы (`PLATFORM_EMAIL_FROM`), адрес владельца в нижнем регистре, тема |
| `text`, `html` | String | да |  | Тело письма, до 20000 знаков. Содержит сырой одноразовый токен подтверждения: после использования или замены токена ссылка не работает, письмо остаётся историей. С REV-258 содержит и сырой токен отзыва согласия, который **не истекает** и остаётся читаемым администратору платформы (известный риск прототипа: доставка смоделирована, в боевой почте токен ушёл бы только владельцу). `html` хранится, но API его не отдаёт |
| `ownerRequestId` | ObjectId → `ownerrequests` |  |  | Заявка, к которой относится письмо |
| `createdAt` | Date |  |  | Когда письмо записано |
| `createdAt`, `updatedAt` | Date |  |  | Mongoose-метки времени |

### 4.22. `rightrefunds` — возврат неиспользованной части права (REV-258)

Когда купленное право (`PURCHASE` или `INBOUND`) заканчивается раньше срока из-за отказа бизнеса (клик по отписке, REV-227) или отзыва согласия владельцем (REV-258), студия получает назад пропорциональную часть цены. Запись создаётся в статусе `PENDING` внутри транзакции отказа (`optOutInSession`), Stripe вызывает воркер уже после коммита. Принадлежит студии-покупателю (`tenantId`). Сумма — `floor(priceCents × неиспользованное / весь срок)` в целых центах (`proRataRefundCents`, BigInt), не меньше 1; если возвращать нечего, записи нет.

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `tenantId` | ObjectId → `organizations` | да |  | Студия-покупатель; воркер отказывает задаче с чужим `tenantId` |
| `rightId` | ObjectId → `contactrights` | да |  | Закончившееся право; **уникален**: один возврат на право |
| `reservationId` | ObjectId → `lotreservations` | да |  | `SUCCEEDED`-удержание, которым право куплено; к нему привязаны записи журнала |
| `lotId` | ObjectId → `lots` | да |  | Лот |
| `businessId` | ObjectId → `businesses` | да |  | Бизнес права |
| `paymentIntentId` | String |  |  | PaymentIntent оплаты; без него возврат сразу `FAILED` (`no_payment`) |
| `amountCents` | Number | да |  | Сумма возврата, не меньше 1 |
| `priceCents` | Number | да |  | Сколько студия заплатила (сумма удержания), не меньше 0 |
| `currency` | String | да |  | Код валюты, верхний регистр |
| `clock` | вложенный объект | да |  | Часы, по которым посчитана сумма |
| `clock.grantedAt` | Date | да |  | Когда выдано право |
| `clock.expiresAt` | Date | да |  | Когда право истекло бы |
| `clock.endedAt` | Date | да |  | Когда право закончилось |
| `cause` | String (enum) | да |  | `opt_out` (отказ бизнеса, REV-227) или `owner_withdrawal` (отзыв согласия, REV-258) |
| `status` | String (enum) |  |  | `PENDING`, `CREATED`, `SUCCEEDED`, `FAILED`; по умолчанию `PENDING`. Переходы — `RIGHT_REFUND_TRANSITIONS` (`@revamp/validation`): `PENDING` → `CREATED` / `FAILED`; `CREATED` → `SUCCEEDED` / `FAILED`; `SUCCEEDED` → `FAILED` (банк вернул возврат: не теряется молча); `FAILED` конечный (повтор — REV-241). Каждая запись — сравнение-и-замена `status: { $in: rightRefundStatusesInto(to) }` вместе с записью журнала `PARTIAL_REFUND_*` в одной транзакции |
| `refundId` | String |  |  | Возврат Stripe, пишется вместе с `CREATED`; уникален (разреженный индекс) |
| `refundCreatedAt` | Date |  |  | Когда записан `CREATED` |
| `settledAt` | Date |  |  | Когда возврат завершён (`SUCCEEDED` или `FAILED`) |
| `failure` | вложенный объект |  |  | Причина провала |
| `failure.code` | String | да |  | До 100 знаков: `no_payment`, код Stripe, `stripe_failed`, `stripe_canceled` |
| `failure.message` | String | да |  | До 300 знаков |
| `failure.at` | Date | да |  | Когда записан провал |
| `createdAt`, `updatedAt` | Date |  |  | Mongoose-метки времени; по `updatedAt` работают подмёты |

### 4.8. `organizations` — студия

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `name` | String | да |  | Название студии, не длиннее 100 знаков, пробелы по краям убираются |
| `sender` | вложенный объект |  | ✔ | Отправитель аутрича студии (REV-221): `name` (до 100 знаков) и `address` (нижний регистр); задает владелец, удалить нельзя, только сменить; без него одобрение отклоняется |

### 4.9. `users` — пользователь

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `email` | String | да | ✔ | Нижний регистр, не длиннее 254 знаков, уникален на всю платформу (уникальный индекс) |
| `passwordHash` | String | да | ✔ (хэш) | `scrypt$<соль hex>$<ключ hex>`, соль случайная 16 байт; пароль не хранится, не возвращается API и не логируется |
| `name` | String |  | ✔ | Имя, не длиннее 100 знаков |

### 4.10. `memberships` — членство в студии

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `userId` | ObjectId | да |  | Ссылка на `users`; вместе с `organizationId` уникальна |
| `organizationId` | ObjectId | да |  | Ссылка на `organizations`, индекс |
| `role` | String (enum) | да |  | `owner`, `operator` или `viewer` (`ORGANIZATION_ROLES`, REV-207): `viewer` читает, `operator` меняет данные, `owner` ещё управляет командой |

### 4.11. `invitations` — приглашение в студию (REV-207)

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `organizationId` | ObjectId | да |  | Ссылка на `organizations`; вместе с `createdAt` в индексе для экрана «Команда» |
| `email` | String | да | ✔ | Адрес, на который выдано приглашение; нижний регистр, не длиннее 254 знаков; присоединиться можно только с ним |
| `role` | String (enum) | да |  | `owner`, `operator` или `viewer`: роль, которую получит принявший |
| `tokenHash` | String | да |  | SHA-256 одноразового токена (32 случайных байта); уникален; сам токен нигде не хранится и показывается владельцу один раз |
| `invitedBy` | ObjectId | да |  | Ссылка на `users`: кто пригласил |
| `expiresAt` | Date | да |  | Срок действия, 7 дней от создания |
| `acceptedAt` | Date |  |  | Время использования; ставится один раз атомарным условным обновлением |
| `revokedAt` | Date |  |  | Время отзыва владельцем или замены новым приглашением на тот же адрес |

### 4.23. `schemamigrations` — журнал миграций (REV-276)

Одна запись на применённую миграцию реестра `MIGRATIONS` (`packages/db/src/migrations.ts`). Пишет только `runMigrations`, который вызывает шаг миграций при выкатке (`deploy/deploy.sh`) до переключения на новый релиз. Ни студии, ни платформа эти записи не читают.

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `_id` | String | да |  | Id миграции, например `2026-12-13-create-indexes`; уникальность `_id` не даёт записать миграцию дважды |
| `appliedAt` | Date | да |  | Когда миграция применена |
| `release` | String | да |  | Релиз (тег образа, первые 12 знаков коммита), который её применил |

### 4.24. `privacyrequests` — журнал запросов субъектов данных (REV-295)

Одна запись на каждый поиск, выгрузку или стирание во вкладке Privacy администратора. Персональных данных нет: субъект хранится только HMAC. `tenantId` нет; пишет и читает только платформенный администратор. TTL 3 года по `createdAt` (REV-294). Восстановление из бэкапа (REV-299) повторяет стирания из этой коллекции.

| Поле | Тип | Обяз. | ПДн | Ограничения и смысл |
| --- | --- | --- | --- | --- |
| `kind` | String (enum) | да |  | `lookup`, `export`, `erase` |
| `subjectKind` | String (enum) | да |  | `email` или `domain` |
| `subjectHash` | String | да |  | HMAC-SHA256 (ключ из `JWT_SECRET` под своей меткой) от `<subjectKind>:<нормализованное значение>`, 64 hex; само значение не хранится |
| `actorUserId` | ObjectId → `users` | да |  | Администратор, выполнивший запрос |
| `counts` | массив |  |  | Что найдено и изменено, по коллекциям |
| `counts.collectionName` | String (enum) | да |  | Коллекция (`PRIVACY_COLLECTIONS` и сохраняемые `PRIVACY_RETAINED_COLLECTIONS`) |
| `counts.matched`, `counts.deleted`, `counts.anonymised`, `counts.retained` | Number | да |  | Счётчики, не меньше 0 |
| `erasedIds` | массив |  |  | Только у стирания: что удалено или обезличено |
| `erasedIds.collectionName` | String (enum) | да |  | Коллекция |
| `erasedIds.mode` | String (enum) | да |  | `deleted` или `anonymised` |
| `erasedIds.ids` | ObjectId[] |  |  | Идентификаторы записей |
| `storageFailed` | массив |  |  | Только у стирания: объекты хранилища, которые не удалось удалить; следующее стирание того же субъекта повторяет их |
| `storageFailed.bucket` | String (enum) | да |  | `assets` (`revamp-assets`) или `demos` (`revamp-demos`) |
| `storageFailed.key`, `storageFailed.prefix` | String |  |  | Ключ объекта или префикс, до 1024 знаков |
| `completedAt` | Date |  |  | Когда запрос завершён |
| `error` | String |  |  | Причина отказа или сбоя (без адресов) |
| `createdAt`, `updatedAt` | Date |  |  | Mongoose-метки времени; `createdAt` — TTL 3 года |

## 5. Логическая схема

ER-диаграмма покрывает все 21 коллекцию и каждое поле-ссылку (`ObjectId` с `ref`). Подпись связи — имя поля в дочерней коллекции. Кратность в нотации «вороньей лапки»: `||` — ровно один, `|o` — ноль или один, `o{` — ноль или много, `o|` — ноль или один на другой стороне. Ссылка без `required` рисуется как `|o` на стороне родителя; связь, которую держит уникальный индекс, — как `o|` на стороне ребёнка. Полноту диаграммы проверяет `npm run docs:check-dictionary` (`[ER diagram]`, REV-180): каждая модель — сущность, каждое поле-ссылка — подписанная связь между двумя её сущностями.

```mermaid
erDiagram
    %% Студии и пользователи (REV-206, REV-207)
    Organization ||--o{ Membership : "organizationId"
    User ||--o{ Membership : "userId (unique с organizationId)"
    Organization ||--o{ Invitation : "organizationId"
    User ||--o{ Invitation : "invitedBy"

    %% Общий бизнес и лиды студий (REV-208, REV-209)
    Organization |o--o{ Lead : "tenantId (unique с businessId)"
    Business |o--o{ Lead : "businessId"
    OwnerRequest |o--o{ Lead : "ownerRequestId"
    Lead |o--o{ Audit : "leadId"
    Business |o--o{ Audit : "businessId"

    %% Конвейер лида: демо, письмо, события
    Lead ||--o| MvpProject : "leadId (unique)"
    Audit ||--o{ MvpProject : "auditId"
    Organization |o--o{ MvpProject : "tenantId"
    Lead ||--o| EmailCampaign : "leadId (unique)"
    Audit |o--o{ EmailCampaign : "auditId"
    MvpProject |o--o{ EmailCampaign : "mvpProjectId"
    Organization |o--o{ EmailCampaign : "tenantId"
    Lead |o--o{ AnalyticsEvent : "leadId"
    EmailCampaign |o--o{ AnalyticsEvent : "campaignId"
    OwnerRequest |o--o{ EmailCampaign : "legalBasis.consentRequestId (REV-298)"
    MvpProject |o--o{ AnalyticsEvent : "mvpProjectId"
    Organization |o--o{ AnalyticsEvent : "tenantId"

    %% Реестр контактов (REV-224)
    Organization ||--o{ ContactRight : "tenantId"
    Business ||--o{ ContactRight : "businessId"
    Lead ||--o{ ContactRight : "leadId"
    OwnerRequest |o--o{ ContactRight : "ownerRequestId"
    ContactRight |o--o| Business : "contactHold.rightId (действующее право)"
    Organization |o--o{ Business : "contactHold.tenantId"
    SuppressedAddress {
        string hash "SHA-256 адреса, unique; без ссылок"
    }
    User |o--o{ PrivacyRequest : "actorUserId (REV-295)"
    PrivacyRequest {
        string subjectHash "HMAC субъекта (адрес или домен не хранится); TTL 3 года (REV-294)"
    }

    %% Лоты, интересы, сканирования (REV-232, REV-236, REV-237)
    Business ||--o{ Lot : "businessId (живой лот один)"
    Audit ||--o{ Lot : "auditId"
    OwnerRequest |o--o{ Lot : "ownerRequestId (INBOUND)"
    Organization ||--o{ Interest : "tenantId (unique с niche, cityKey)"
    User ||--o{ Interest : "createdBy"
    User |o--o{ PlatformScan : "requestedBy"

    %% Покупка, журнал, возвраты (REV-234, REV-235, REV-258)
    Lot ||--o{ LotReservation : "lotId (PENDING одна)"
    Organization ||--o{ LotReservation : "tenantId"
    Business ||--o{ LotReservation : "businessId"
    Audit ||--o{ LotReservation : "auditId"
    User ||--o{ LotReservation : "userId"
    Lead |o--o{ LotReservation : "leadId"
    ContactRight |o--o{ LotReservation : "rightId"
    LotReservation ||--o{ LedgerEntry : "reservationId"
    Organization ||--o{ LedgerEntry : "tenantId"
    Lot ||--o{ LedgerEntry : "lotId"
    ContactRight ||--o| RightRefund : "rightId (unique)"
    LotReservation ||--o{ RightRefund : "reservationId"
    Organization ||--o{ RightRefund : "tenantId"
    Lot ||--o{ RightRefund : "lotId"
    Business ||--o{ RightRefund : "businessId"

    %% Заявка владельца (REV-254…REV-258)
    Business ||--o{ OwnerRequest : "businessId"
    Audit ||--o{ OwnerRequest : "auditId"
    Lot |o--o{ OwnerRequest : "lotId"
    ContactRight |o--o{ OwnerRequest : "rightId"
    OwnerRequest |o--o{ OwnerRequest : "preview.reusedFromRequestId"
    OwnerRequest ||--o{ PlatformEmail : "ownerRequestId"

    %% Журнал миграций (REV-276): ключ — id миграции, ссылок нет
    SchemaMigration {
        string _id "id миграции"
    }
```

Лид — корень конвейера студии: `Audit`, `MvpProject`, `EmailCampaign` и `AnalyticsEvent` хранят его `_id` в поле `leadId`, `MvpProject` и `EmailCampaign` — один к одному (уникальный индекс, REV-201). `Business`, `Audit` и `Lot` общие для всех студий; студии принадлежит то, у чего есть `tenantId`. `Audit.leadId` пуст у аудитов платформы и проверок владельца, поэтому связь с лидом — «ноль или один». `Lot.ownerRequestId` обязателен только для лотов `INBOUND`. Связи по ссылкам держит код, а не база: внешних ключей и каскадного удаления в MongoDB нет (раздел 7). Диаграмма с полями лежит в `blueprint.md` §4.

## 6. Индексы и их обоснование

Индексы объявлены в схемах Mongoose, и Mongoose строит их при старте приложения (`readWrite` для этого достаточно). Каждый индекс ниже связан с запросом, который я нашёл в коде API и воркеров; если запроса нет, это сказано прямо. Что запрос действительно выбирает этот индекс, проверено `explain` на настоящем `mongod` (раздел 6.1, REV-180).

| Коллекция | Индекс | Тип | Какой запрос обслуживает |
| --- | --- | --- | --- |
| `leads` | `{ domain: 1 }`, `{ externalId: 1 }`, `{ phoneE164: 1 }` | однополевые | Импорт из поиска бизнесов: `Lead.find({ $or: [externalId, domain, phoneE164] })` ищет, не завели ли этот бизнес раньше (REV-35). Без индексов каждый импорт читал бы всю коллекцию |
| `leads` | `{ status: 1 }` | однополевой | Восстановление зависших лидов при старте воркеров: `Lead.find({ status: 'AUDITED', … })` (`stalledAuditedLeadFilter`, REV-204). Атомарные переходы `findOneAndUpdate({ _id, status: { $in } })` идут по `_id` |
| `leads` | `{ tenantId: 1, onePageBrochure: -1, createdAt: -1 }` | составной | Список лидов студии `LEAD_LIST_SORT` (сайты из одной страницы первыми, новые первыми) внутри `scopeFor()`: индекс повторяет фильтр студии и порядок сортировки, поэтому `skip` / `limit` идут без сортировки в памяти. Фильтр по нише (`niche`) применяется поверх этого индекса |
| `leads` | `{ tenantId: 1, status: 1 }` | составной | Фильтр списка лидов студии по статусу (`LeadService.getLeads`) |
| `audits` | `{ leadId: 1 }` | однополевой | Каждый запрос к аудитам: `findOne({ leadId }).sort({ createdAt: -1 })`, `findOne({ leadId, status: 'COMPLETED' })` |
| `mvpprojects` | `{ leadId: 1 }` | **уникальный** | Один MVP на лид (REV-201) и поиск по лиду в списке (`find({ leadId: { $in } })`), в трекинге и при публикации |
| `mvpprojects` | `{ previewSlug: 1 }` | **уникальный** | Адрес демо не должен повторяться; поиск проекта по slug в `GET /mvp/…` |
| `emailcampaigns` | `{ leadId: 1 }` | **уникальный** | Одна кампания на лид (REV-201) и поиск кампании лида в воркере писем (`$or: [{ _id }, { leadId }]`) и в одобрении |
| `users` | `{ email: 1 }` | **уникальный** | Вход ищет пользователя по e-mail (`User.findOne({ email })`); уникальность делает двойную регистрацию ошибкой E11000 → `409 EMAIL_TAKEN`, в том числе при гонке из 20 запросов (тест на настоящем `mongod`) |
| `memberships` | `{ userId: 1, organizationId: 1 }` | **уникальный** составной | Один пользователь входит в студию один раз; тот же индекс обслуживает «членства пользователя» при входе и `GET /auth/me` |
| `businesses` | `{ domain: 1 }` | **уникальный** | Добавление лида ищет и создаёт бизнес по домену (upsert с фильтром `{ domain }`); уникальность делает один бизнес на сайт и при гонке двух студий (20 параллельных добавлений на настоящем `mongod`) |
| `leads` | `{ tenantId: 1, businessId: 1 }` | **уникальный, частичный** | Студия имеет не больше одного лида на бизнес; условие `tenantId` и `businessId` — ObjectId, поэтому лиды до разделения не ограничены. Повторное добавление — `409 LEAD_ALREADY_EXISTS`. **Только ограничение:** поиск лида студии по бизнесу (`addLeadToBusiness`) идёт по `{ businessId: 1 }`, потому что планировщик не выводит условие индекса `$type: 'objectId'` из равенства, и частичный индекс для поиска не подходит. **Решение REV-285:** так и оставить — индекс только ограничение, по замыслу. Поиск по `businessId_1` и так IXSCAN по очень избирательному ключу (у бизнеса единицы лидов), а снятие условия `$type` потребовало бы удалить и заново построить уникальный индекс на продакшене. Пересмотреть, только если `businessId_1` перестанет быть избирательным |
| `leads` | `{ businessId: 1 }` | однополевой | Лиды бизнеса: отписка (`optOutInSession`), поиск лида студии при добавлении (`addLeadToBusiness`), миграции |
| `audits` | `{ businessId: 1, status: 1, createdAt: -1 }` | составной | `findAuditForLead`, `auditBelongsToLead` и добавление лида ищут самый новый `COMPLETED`-аудит бизнеса; без индекса каждый такой запрос просматривал бы все завершённые аудиты |
| `memberships` | `{ organizationId: 1 }` | однополевой | «Участники студии» на экране «Команда» и подсчёт владельцев при смене роли (REV-207) |
| `invitations` | `{ tokenHash: 1 }` | **уникальный** | Страница присоединения и принятие ищут приглашение по хэшу токена из ссылки; уникальность исключает два приглашения с одним токеном |
| `invitations` | `{ organizationId: 1, createdAt: -1 }` | составной | Список действующих приглашений студии на экране «Команда», новые первыми |
| `contactrights` | `{ tenantId: 1, businessId: 1, expiresAt: -1 }` | составной | Действующее право студии на бизнес (`findActiveContactRight`): одобрение и отправка (REV-226) |
| `contactrights` | `{ leadId: 1 }` | однополевой | Право лида (`findActiveContactRight` по `leadId`, дашборд, REV-228) |
| `suppressedaddresses` | `{ hash: 1 }` | **уникальный** | Проверка адреса при выдаче права и одобрении; один хэш на адрес |
| `lots` | `{ businessId: 1 }` с условием `live: true` | **уникальный, частичный** | У бизнеса не больше одного живого лота (`DRAFT`, `OPEN`, `RESERVED`); второй `POST /admin/lots` — `409 LOT_ALREADY_LIVE`, в том числе при гонке. Поле `live` снимается у `SOLD` и `WITHDRAWN`, поэтому снятый лот не мешает новому |
| `lots` | `{ status: 1, niche: 1, city: 1, band: 1 }` | составной | Список `GET /admin/lots` по статусу и будущая витрина студий по нише, городу и полосе (REV-233) |
| `lotreservations` | `{ lotId: 1 }` с условием `status: PENDING` | **уникальный, частичный** | Не больше одного ожидающего удержания на лот: вторая защита за сравнением-и-заменой самого лота (`OPEN` → `RESERVED`) |
| `lotreservations` | `{ paymentIntentId: 1 }` | **уникальный, разреженный** | Вебхук находит удержание по PaymentIntent; у удержания без оплаты (ещё не создан) поля нет |
| `lotreservations` | `{ tenantId: 1, status: 1 }` | составной | Предел `MAX_PURCHASED_RIGHTS_PER_STUDIO`: счёт ожидающих удержаний студии |
| `lotreservations` | `{ status: 1, paidAt: 1 }` | составной | Подмёт `PAID`-удержаний, у которых пропала задача проверки `verify-purchase` (REV-235), раз в 60 с |
| `lotreservations` | `{ status: 1, expiresAt: 1 }` | составной | Подмёт просроченных `PENDING` при старте воркера и каждые 60 с |
| `ledgerentries` | `{ stripeEventId: 1 }` | **уникальный, разреженный** | Повторное событие Stripe не пишет вторую запись |
| `ledgerentries` | `{ reservationId: 1, type: 1 }` | **уникальный, частичный** | Для типов `PAYMENT_CREATED`, `PAYMENT_SUCCEEDED`, `BUSINESS_INVALID`, `REFUND_CREATED`, `REFUND_SUCCEEDED`: у удержания по одной записи каждого (повтор задачи не пишет дважды) |
| `ledgerentries` | `{ type: 1, reservationId: 1 }`, имя `partial_refund_once` | **уникальный, частичный** | Для типов `PARTIAL_REFUND_CREATED`, `PARTIAL_REFUND_SUCCEEDED`, `PARTIAL_REFUND_FAILED` (REV-258): у удержания по одной записи каждого. Отдельный индекс с другим порядком ключей: Mongoose не меняет уже созданный индекс |
| `ledgerentries` | `{ reservationId: 1, type: 1, attempt: 1 }`, имя `refund_attempt_once` | **уникальный, частичный** | REV-241: для `REFUND_RETRY_CREATED` и `REFUND_FAILED` с полем `attempt` — каждый повтор полного возврата пишется один раз, даже если два подмёта гонятся. `REFUND_FAILED` из вебхука (без `attempt`) не затрагивает |
| `platformscans` | `{ niche: 1, cityKey: 1 }` с условием `status` `QUEUED` или `RUNNING` | **уникальный, частичный** | Не больше одного активного сканирования на область; второй запрос — `409 SCAN_ALREADY_ACTIVE`, в том числе при гонке |
| `platformscans` | `{ niche: 1, cityKey: 1, createdAt: -1 }` | составной | Окно повтора: последнее сканирование области (7 дней) и пауза после неудачи (24 часа) |
| `platformscans` | `{ status: 1, createdAt: -1 }` | составной | `GET /admin/scans` по статусу, новые первыми |
| `ownerrequests` | `{ viewTokenHash: 1 }` | **уникальный** | Ссылка владельца находит заявку по хэшу токена |
| `ownerrequests` | `{ businessId: 1, createdAt: -1 }` | составной | Аудиты прежних заявок бизнеса при новой проверке (`OwnerRequest.distinct('auditId', { businessId })`, `lots.ts`). Фильтр только по `businessId`, поэтому так же дёшево его обслуживают два других индекса с `businessId` первым ключом; планировщик выбирает между ними, а порядок `createdAt` этим запросом не используется |
| `ownerrequests` | `{ businessId: 1, 'preview.status': 1, 'preview.readyAt': -1 }` | составной | Повторное использование готового прототипа бизнеса (`findReusableOwnerPreview`, REV-256): самое новое готовое превью |
| `ownerrequests` | `{ status: 1, expiresAt: 1 }` | составной | Истечение ссылок по статусу |
| `ownerrequests` | `{ 'confirmation.tokenHash': 1 }` | **уникальный**, частичный | Подтверждение находит заявку по хэшу токена из ссылки |
| `ownerrequests` | `{ 'confirmation.withdrawTokenHash': 1 }` | **уникальный**, частичный | Ссылка отзыва находит заявку по хэшу токена (REV-258) |
| `ownerrequests` | `{ businessId: 1, status: 1, 'consent.placement': 1 }` | составной | Хук окончания резерва находит согласия бизнеса, которые ждут (`PENDING_RESERVATION`, REV-257) |
| `rightrefunds` | `{ rightId: 1 }` | **уникальный** | Один возврат на право (REV-258) |
| `rightrefunds` | `{ refundId: 1 }` | **уникальный**, разреженный | Вебхук находит возврат по id Stripe |
| `rightrefunds` | `{ status: 1, updatedAt: 1 }` | составной | Подмёты: `PENDING` старше двух минут ставятся в очередь заново, `CREATED` старше часа сверяются со Stripe |
| `interests` | `{ tenantId: 1, niche: 1, cityKey: 1 }` | **уникальный** составной | Студия не заводит один интерес дважды: повтор — E11000 → `409 INTEREST_ALREADY_EXISTS` (с `details.interestId` собственного интереса); он же обслуживает «интересы студии» (`GET /interests`) |
| `interests` | `{ niche: 1, cityKey: 1 }` | составной | Подсчёт спроса `GET /admin/demand`: группировка по нише и городу, фильтр по нише |
| `lotreservations` | `{ rightId: 1 }` | разреженный | Удержание, выдавшее право, при частичном возврате (`writePendingRightRefund`, REV-258) |
| `mvpprojects` | `{ tenantId: 1 }` | однополевой | Подсчёт и перенос документов студии в `migrate:tenants` (REV-209). Обычные чтения идут через `scopeFor()` с более избирательным полем, и планировщик берёт его индекс |
| `emailcampaigns` | `{ tenantId: 1 }` | однополевой | Подсчёт и перенос документов студии в `migrate:tenants` (REV-209). Обычные чтения идут через `scopeFor()` с более избирательным полем, и планировщик берёт его индекс |
| `analyticsevents` | `{ tenantId: 1 }` | однополевой | Подсчёт и перенос документов студии в `migrate:tenants` (REV-209). Обычные чтения идут через `scopeFor()` с более избирательным полем, и планировщик берёт его индекс |
| `lots` | `{ status: 1, releaseAt: -1 }` | составной | `GET /lots` (REV-233): открытые лоты с `releaseAt <= now`, новые первыми, без просмотра всей коллекции |
| `platformemails` | `{ createdAt: -1, _id: -1 }` | составной | Outbox администратора `GET /admin/platform-emails` (`listPlatformEmails`): сортировка `{ createdAt: -1, _id: -1 }` идёт по индексу, без просмотра всей коллекции и сортировки в памяти (REV-285; прежний `{ createdAt: -1 }` эту сортировку не покрывал) |
| `ledgerentries` | `{ reservationId: 1, createdAt: 1 }` | составной | Подмёт повторов полного возврата (REV-241): записи возврата удержаний в `REFUNDING` (`refundingWithEntries`, `refund-retries.ts`) |
| `analyticsevents` | `{ timestamp: 1 }` | TTL 365 дней | Срок хранения событий отслеживания (REV-294, Privacy Notice §5); запросы его не читают, кроме поиска последней активности лида ежедневной задачей `retention-sweep` |
| `platformemails` | `{ createdAt: 1 }` | TTL 90 дней | Срок хранения писем подтверждения владельцам (REV-294) |
| `privacyrequests` | `{ createdAt: 1 }` | TTL 3 года | Срок хранения журнала запросов субъектов (REV-294, REV-295) |
| `emailcampaigns` | `{ trackingToken: 1 }` | **уникальный** | Горячий путь: каждое открытие письма, клик и отписка ищут кампанию по токену (`/track/…`, публичные адреса). Уникальность не даёт двум письмам один токен |

Индексов без запроса больше нет (REV-285): 20 незадействованных индексов (восемь у `analyticsevents`, `leads.niche`, `leads.contactEmail`, `leads.{ onePageBrochure, createdAt }`, `audits.status`, `mvpprojects.auditId`, `emailcampaigns.status`, `emailcampaigns.recipientEmail`, `contactrights.{ businessId, expiresAt }`, `lots.auditId`, `ledgerentries.{ tenantId, createdAt }`, `rightrefunds.{ tenantId, createdAt }` и прежний `platformemails.{ createdAt }`) схемы больше не объявляют; сами индексы удаляет миграция реестра в следующем релизе (правило «только расширение», REV-276). Индекс для будущего экрана добавляется вместе с его запросом. Уникальные индексы-ограничения, которые запросы не читают, перечислены в разделе 6.1.

Два замечания по коду, которые стоит исправить отдельным тикетом: (1) `trackingToken` и `previewSlug` объявлены с `unique: true` и `index: true` одновременно, то есть объявление избыточно (Mongoose строит из него один уникальный индекс, вреда для базы нет); (2) однополевые `leadId` и `trackingToken` в `analyticsevents` перекрыты составными индексами, начинающимися с тех же полей.

### 6.1. Проверка планов запросов (`explain`, REV-180)

Каждый индекс проверен на настоящем `mongod` (тот же `mongodb-memory-server`, что у остальных тестов на базе) в `packages/db/src/__tests__/real-mongo.spec.ts`, блок `index plans (REV-180)`:

1. Коллекции заполняются около 2 500 документами: 5 студий, 60 бизнесов, 300 лидов, все статусы, две ниши и два города, даты за 200 дней. Так у планировщика есть конкурирующие индексы, и пробный прогон выбирает по-настоящему.
2. Каталог `PLANS` — 47 запросов, каждый скопирован из кода, с указанием функции и файла. Для каждого `explain('executionStats')` должен показать в выигравшем плане `IXSCAN` по ожидаемому индексу, без `COLLSCAN` и без стадии `SORT`, если у запроса есть сортировка. Четыре запроса сортируют в памяти небольшую выборку после индекса (`audits` по `leadId`, оба запроса прав, `platformscans` с `_id` для устойчивого порядка), это отмечено явно. Где фильтр называет только общий первый ключ нескольких индексов, допускается любой из них (ничья).
3. `NOT_QUERIED` — индексы без запроса, каждый с причиной: ограничения уникальности (их доказывают тесты гонок в том же файле) и незадействованные индексы из таблицы выше. Для трёх находок реальный запрос тоже прогоняется через `explain` и показан ниже.
4. Тест-страж сравнивает все индексы, которые есть в базе после `init()`, с `PLANS` и `NOT_QUERIED`: новый индекс без запроса или причины, как и устаревшая запись, роняет тест.

Таблица ниже — отчёт этого теста (`REVAMP_EXPLAIN_REPORT=<файл> npx vitest run packages/db/src/__tests__/real-mongo.spec.ts -t "index plans"`): сколько документов вернул запрос, сколько ключей индекса и документов прочитано, была ли сортировка в памяти.

| Коллекция | Индекс | Запрос (источник) | Вернул | Ключей | Документов | `SORT` |
| --- | --- | --- | --- | --- | --- | --- |
| `leads` | `businessId_1` | optOutInSession: Lead.find({ businessId }) (opt-out.ts) | 5 | 5 | 5 | нет |
| `leads` | `externalId_1` | findExistingLeadIds: scope.leads.find(leadMatchFilter(...)) (discovery.service.ts) | 0 | 13 | 4 | нет |
| `leads` | `domain_1` | findExistingLeadIds: scope.leads.find(leadMatchFilter(...)) (discovery.service.ts) | 0 | 13 | 4 | нет |
| `leads` | `phoneE164_1` | findExistingLeadIds: scope.leads.find(leadMatchFilter(...)) (discovery.service.ts) | 0 | 13 | 4 | нет |
| `leads` | `status_1` | recoverStalledAuditedLeads: Lead.find(stalledAuditedLeadFilter()) (stalled-lead-recovery.ts) | 11 | 12 | 12 | нет |
| `leads` | `tenantId_1_onePageBrochure_-1_createdAt_-1` | LeadService.getLeads: scope.leads.find({}).sort(LEAD_LIST_SORT) (lead.service.ts) | 20 | 20 | 20 | нет |
| `leads` | `tenantId_1_status_1` | LeadService.getLeads: scope.leads.countDocuments({ status }) (lead.service.ts) | 24 | 24 | 24 | нет |
| `audits` | `leadId_1` | findAuditForLead: Audit.findOne({ leadId }).sort({ createdAt: -1 }) (audit-for-lead.ts) | 1 | 1 | 1 | да |
| `audits` | `businessId_1_status_1_createdAt_-1` | findAuditForLead: Audit.findOne({ businessId, status: COMPLETED }).sort({ createdAt: -1 }) (audit-for-lead.ts) | 1 | 1 | 1 | нет |
| `mvpprojects` | `leadId_1` | TrackingService: scope.mvps.findOne({ leadId }) (tracking.service.ts) | 1 | 1 | 1 | нет |
| `mvpprojects` | `previewSlug_1` | bySecret.mvpBySlug: MvpProject.findOne({ previewSlug }) (tenant-scope.ts) | 1 | 1 | 1 | нет |
| `mvpprojects` | `tenantId_1` | migrateTenants: MvpProject.countDocuments(missing) (tenant-migration.ts, run by hand) | 0 | 1 | 0 | нет |
| `emailcampaigns` | `leadId_1` | outreach service: scope.campaigns.findOne({ leadId }) (outreach.service.ts) | 1 | 1 | 1 | нет |
| `emailcampaigns` | `trackingToken_1` | bySecret.campaignByToken: EmailCampaign.findOne({ trackingToken }) (tenant-scope.ts) | 1 | 1 | 1 | нет |
| `emailcampaigns` | `tenantId_1` | migrateTenants: EmailCampaign.countDocuments(missing) (tenant-migration.ts, run by hand) | 0 | 1 | 0 | нет |
| `analyticsevents` | `tenantId_1` | migrateTenants: AnalyticsEvent.countDocuments(missing) (tenant-migration.ts, run by hand) | 0 | 1 | 0 | нет |
| `users` | `email_1` | loginUser: User.findOne({ email }) (auth.service.ts) | 1 | 1 | 1 | нет |
| `memberships` | `userId_1_organizationId_1` | findMembershipRole: Membership.findOne({ userId, organizationId }) (membership.service.ts) | 1 | 1 | 1 | нет |
| `memberships` | `organizationId_1` | ownersLeftAfterLeaving: Membership.countDocuments({ organizationId, role }) (organization-members.ts) | 3 | 7 | 7 | нет |
| `invitations` | `tokenHash_1` | findInvitation: Invitation.findOne({ tokenHash }) (organization-members.ts) | 1 | 1 | 1 | нет |
| `invitations` | `organizationId_1_createdAt_-1` | listOrganizationMembers: Invitation.find({ organizationId, pending }).sort({ createdAt: -1 }) (organization-members.ts) | 5 | 8 | 8 | нет |
| `businesses` | `domain_1` | upsertBusinessByDomain: Business.findOneAndUpdate({ domain }) (add-lead-to-business.ts) | 1 | 1 | 1 | нет |
| `suppressedaddresses` | `hash_1` | isAddressSuppressed: SuppressedAddress.exists({ hash }) (opt-out.ts) | 1 | 1 | 1 | нет |
| `contactrights` | `tenantId_1_businessId_1_expiresAt_-1` | findActiveContactRight({ tenantId, businessId }) (contact-rights.ts) | 0 | 3 | 3 | да |
| `contactrights` | `leadId_1` | findActiveContactRight({ leadId }) (contact-rights.ts) | 0 | 1 | 1 | да |
| `lots` | `businessId_1` | placeOwnerConsent: Lot.findOne({ businessId, live: true }) (owner-consent.ts) | 1 | 1 | 1 | нет |
| `lots` | `status_1_releaseAt_-1` | listMaskedLots: Lot.aggregate([{ $match: { status: OPEN, releaseAt } }]) (lots.ts) | 34 | 34 | 34 | нет |
| `lots` | `status_1_niche_1_city_1_band_1` | listMaskedLots: Lot.aggregate([{ $match: { status: OPEN, releaseAt, niche, band } }]) (lots.ts) | 4 | 7 | 5 | нет |
| `interests` | `tenantId_1_niche_1_cityKey_1` | createInterest: scope.interests.findOne({ niche, cityKey }) (interest.service.ts) | 1 | 1 | 1 | нет |
| `interests` | `niche_1_cityKey_1` | demandFor: Interest.distinct(tenantId, { niche, cityKey }) (interest-demand.ts) | 5 | 5 | 5 | нет |
| `platformscans` | `niche_1_cityKey_1` | requestScan: PlatformScan.updateMany({ niche, cityKey, status active, updatedAt }) (scans.ts) | 0 | 1 | 1 | нет |
| `platformscans` | `niche_1_cityKey_1_createdAt_-1` | requestScan: PlatformScan.findOne({ niche, cityKey, status not FAILED, createdAt }).sort({ createdAt: -1 }) (scans.ts) | 2 | 2 | 2 | нет |
| `platformscans` | `status_1_createdAt_-1` | listScans: PlatformScan.find({ status }).sort({ createdAt: -1, _id: -1 }) (scan.service.ts) | 20 | 52 | 52 | да |
| `lotreservations` | `paymentIntentId_1` | reservationByPaymentIntent: LotReservation.findOne({ paymentIntentId }) (payment-lookup.ts) | 1 | 1 | 1 | нет |
| `lotreservations` | `tenantId_1_status_1` | reserveLot: LotReservation.countDocuments({ tenantId, status: PENDING }) (lot-purchase.ts) | 1 | 1 | 1 | нет |
| `lotreservations` | `status_1_paidAt_1` | sweepPaidReservations: LotReservation.find({ status: PAID, paidAt }) (lot-reservation.worker.ts) | 0 | 0 | 0 | нет |
| `lotreservations` | `status_1_expiresAt_1` (ничья) | sweepLotReservations: LotReservation.find({ status: PENDING }) (lot-reservation.worker.ts) | 4 | 4 | 4 | нет |
| `lotreservations` | `rightId_1` | writePendingRightRefund: LotReservation.findOne({ rightId, status: SUCCEEDED }) (right-refunds.ts) | 1 | 2 | 2 | нет |
| `ledgerentries` | `reservationId_1_type_1` | sweepStuckRefunds: LedgerEntry.countDocuments({ reservationId, type: REFUND_CREATED }) (lot-reservation.worker.ts) | 0 | 0 | 0 | нет |
| `ownerrequests` | `businessId_1_createdAt_-1` (ничья) | createPlatformAudit: OwnerRequest.distinct(auditId, { businessId }) (lots.ts) | 3 | 3 | 3 | нет |
| `ownerrequests` | `viewTokenHash_1` | findOwnerRequestByViewToken: OwnerRequest.findOne({ viewTokenHash }) (owner-requests.ts) | 1 | 1 | 1 | нет |
| `ownerrequests` | `confirmation.tokenHash_1` | confirmOwnerAddress: OwnerRequest.findOneAndUpdate({ confirmation.tokenHash, ... }) (owner-requests.ts) | 0 | 1 | 1 | нет |
| `ownerrequests` | `confirmation.withdrawTokenHash_1` | findOwnerRequestByWithdrawToken: OwnerRequest.findOne({ confirmation.withdrawTokenHash }) (owner-withdrawal.ts) | 1 | 1 | 1 | нет |
| `ownerrequests` | `status_1_expiresAt_1` | expireOwnerRequests: OwnerRequest.updateMany({ status in expirable, expiresAt }) (owner-previews.ts) | 36 | 38 | 36 | нет |
| `ownerrequests` | `businessId_1_preview.status_1_preview.readyAt_-1` | findReusableOwnerPreview: OwnerRequest.findOne({ businessId, preview.status: READY, ... }).sort({ preview.readyAt: -1 }) (owner-previews.ts) | 1 | 3 | 3 | нет |
| `ownerrequests` | `businessId_1_status_1_consent.placement_1` | applyPendingOwnerConsent: OwnerRequest.find({ businessId, status: CONSENTED, consent.placement }) (owner-consent.ts) | 0 | 0 | 0 | нет |
| `rightrefunds` | `rightId_1` | writePendingRightRefund: RightRefund.exists({ rightId }) (right-refunds.ts) | 1 | 1 | 1 | нет |
| `rightrefunds` | `refundId_1` | rightRefundByRefundId: RightRefund.findOne({ refundId }) (payment-lookup.ts) | 1 | 1 | 1 | нет |
| `rightrefunds` | `status_1_updatedAt_1` | createdRightRefundsToCheck: RightRefund.find({ status: CREATED, updatedAt }).sort({ updatedAt: 1 }) (right-refunds.ts) | 20 | 20 | 20 | нет |
| `platformemails` | `createdAt_-1__id_-1` | listPlatformEmails: PlatformEmail.find({}).sort({ createdAt: -1, _id: -1 }).limit(20) (owner-requests.ts) | 20 | 20 | 20 | нет |
| `ledgerentries` | `reservationId_1_createdAt_1` | refundingWithEntries: LedgerEntry.find({ reservationId in, type in }).sort({ createdAt: 1, _id: 1 }) (refund-retries.ts) | 5 | 21 | 20 | да |

**Индексы-ограничения**, которые запросы не читают, но без которых нарушится инвариант: `lotreservations.lotId` среди `PENDING`, `ledgerentries.stripeEventId`, `ledgerentries.{ reservationId, type }` (его читает и счёт `sweepStuckRefunds`), `partial_refund_once`, `refund_attempt_once` (REV-241), `leads.{ tenantId, businessId }`. Каждое доказано тестом гонки или повтора на настоящем `mongod`.

**Находки.** Реальный запрос, который планировщик обслуживает не тем индексом, что заложен:

| Коллекция | Индекс | Запрос (источник) | Выбран вместо него | Вернул | Ключей | Документов | `SORT` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `leads` | `tenantId_1_businessId_1` | addLeadToBusiness: Lead.findOne({ tenantId, businessId }) (add-lead-to-business.ts) | `businessId_1` | 1 | 5 | 5 | нет |

Это ожидаемо: индекс — только ограничение (решение REV-285, раздел 6).

REV-180 только задокументировал находки; REV-285 их исправил: outbox получил индекс `{ createdAt: -1, _id: -1 }` (строка в таблице планов выше), а незадействованные индексы схемы больше не объявляют (раздел 6).

## 7. Ключи и ограничения

Целостность данных держится на трёх уровнях: индексы в самой базе, схемы Mongoose в приложении и проверки кода: Zod-схемы на границах (тело каждого запроса API — `validateBody`, каждый ответ LLM — до использования, значения полей `Mixed` — до записи, раздел 4.6). Серверных валидаторов `$jsonSchema` в базе нет, поэтому запись мимо Mongoose не проверяется; это одна из причин давать приложению только `readWrite`, а не административные права.

| Вид | Что и где |
| --- | --- |
| Первичный ключ | `_id` (`ObjectId`) в каждой коллекции; база создаёт уникальный индекс по нему сама |
| Внешние ключи | Все 53 поля-ссылки (`ObjectId` с `ref`) — связи ER-диаграммы раздела 5, подпись связи — имя поля: `tenantId` у девяти коллекций, `businessId`, `leadId`, `auditId`, `lotId`, `reservationId`, `rightId`, `ownerRequestId`, `mvpProjectId`, `campaignId`, `userId`, `organizationId`, `invitedBy`, `createdBy`, `requestedBy`, `contactHold.rightId` / `contactHold.tenantId`, `preview.reusedFromRequestId`. Тип `ObjectId` с `ref` в Mongoose; **база их не проверяет и каскадного удаления нет** |
| Уникальность | `platformscans.{niche, cityKey}` среди `QUEUED` и `RUNNING` (REV-237), `lotreservations.lotId` среди `PENDING`, `lotreservations.paymentIntentId`, `ledgerentries.stripeEventId` и `ledgerentries.{reservationId, type}` для пяти однократных типов (REV-234, REV-235) и `ledgerentries.{type, reservationId}` для трёх типов частичного возврата (`partial_refund_once`, REV-258), `ledgerentries.{reservationId, type, attempt}` для повторов полного возврата (`refund_attempt_once`, REV-241), `rightrefunds.rightId` и `rightrefunds.refundId` (REV-258), `ownerrequests.confirmation.withdrawTokenHash` (REV-258), `interests.{tenantId, niche, cityKey}` (REV-236), `lots.businessId` среди живых лотов (частичный индекс по `live`, REV-232), `businesses.domain` и пара `leads.{tenantId, businessId}` (REV-208), `users.email`, пара `memberships.{userId, organizationId}` (REV-206), `invitations.tokenHash` (REV-207), `ownerrequests.viewTokenHash` (REV-254), `ownerrequests.confirmation.tokenHash` (REV-255), `MvpProject.leadId`, `EmailCampaign.leadId` (один к одному с лидом, REV-201), `MvpProject.previewSlug`, `EmailCampaign.trackingToken` |
| Обязательность | `required` в схемах: для `Lead` — `businessName`, `originalUrl`, `domain`; для `EmailCampaign` — `leadId`, `senderEmail`, `recipientEmail`, `subject`, `bodyHtml`, `trackingToken` (полный список — в словаре) |
| Допустимые значения | `enum` у `niche`, `source`, `status` (в трёх коллекциях), `operatorLocale`, `siteComplexity`, `eventType`, `impact` нарушения доступности, `measurementErrors.measurement` |
| Диапазоны | `totalScore` и все `scores.*` от 0 до 100; `scrollDepthPercent` 0–100; `dwellTimeSeconds` ≥ 0; `businessName`, `city`, `ownerName` ≤ 100 знаков, `contactPhone` ≤ 30 |
| Нормализация | `trim` на строках, `lowercase` у `domain`, `contactEmail`, `recipientEmail` |
| Значения по умолчанию | `Lead.status = QUEUED`, `Lead.niche = other`, `EmailCampaign.status = DRAFT`, `requiresManualReview = true`, счётчики `metrics` = 0 |

**Машина состояний лида (REV-62).** `status` принимает одно из 13 значений. Главный путь: `QUEUED` → `AUDITING` → `AUDITED` → `GENERATING` → `NEEDS_APPROVAL` → `SCHEDULED` → `SENT` → `OPENED` → `CLICKED` → `ENGAGED`. Ответвления: `AUDIT_FAILED` (повтор оператором возвращает в `QUEUED`) и `REJECTED`. `UNSUBSCRIBED` доступен из любого статуса и является конечным: отказ от писем всегда побеждает. Допустимые переходы заданы таблицей `LEAD_TRANSITIONS` (`packages/validation/src/lead-status.ts`); каждая запись статуса делается атомарным фильтром `findOneAndUpdate({ _id, status: { $in: leadStatusesInto(to) } })`, так что устаревшая задача или поздний клик не откатывают лид назад.

**Один MVP и одна кампания на лид (REV-201).** Запись идёт upsert-ом с фильтром `{ leadId }`, без `leadId` в теле обновления: при одновременной вставке MongoDB повторяет вторую как обновление. Два теста на настоящем `mongod` (`real-mongo.spec.ts`) повторяют 20 параллельных upsert-ов и проверяют, что остаётся один документ. Вторую запись для того же лида база отклоняет ошибкой дубликата ключа (E11000).

**Добавление лида — одна транзакция (REV-202, REV-208).** `addLeadToBusiness` находит или создаёт общий бизнес сайта и вставляет лид и его первый аудит (или, если у бизнеса есть `COMPLETED`-аудит, лид сразу `AUDITED` без нового аудита) в одной транзакции, затем задача аудита ставится в очередь с ограничением 5 с. Если Redis не отвечает, лид переходит в `AUDIT_FAILED` с причиной (ребро `QUEUED → AUDIT_FAILED`), API отвечает `503 AUDIT_QUEUE_UNAVAILABLE`, оператор повторяет аудит. Тест на настоящем `mongod` проверяет, что при сбое вставки аудита лида не остаётся.

**Одобрение письма — одна транзакция (REV-203).** `approveOutreachWithCampaign` переводит лид `NEEDS_APPROVAL → SCHEDULED` и записывает одобренную кампанию в одной транзакции; затем задача отправки ставится в очередь с ограничением 5 с. Если Redis не отвечает, `revertOutreachApproval` второй транзакцией возвращает лид и кампанию в `NEEDS_APPROVAL` (ребро `SCHEDULED → NEEDS_APPROVAL`), API отвечает `503 EMAIL_QUEUE_UNAVAILABLE`. Воркер отправляет только лиду в `SCHEDULED`, поэтому без одобрения письмо не уходит. Тест на настоящем `mongod` проверяет, что при сбое записи кампании лид остаётся в `NEEDS_APPROVAL`.

**Зависшие задачи.** Задачу аудита, которую BullMQ признал зависшей (воркер падал), закрывает обработчик `failed`: аудит — `FAILED`, лид — `AUDIT_FAILED` с понятной причиной (`handleAuditJobFailed`, REV-145). Лиды, застрявшие в `QUEUED` до REV-202, находит `npm run repair:queued-leads`.

**То, чего нет (известные пробелы):**

- База не проверяет существование лида при записи `leadId`, и удаление лида не удаляет его аудиты, MVP и кампанию само. В системе нет операции «удалить лида» для оператора (лиды переводятся в `REJECTED` или `UNSUBSCRIBED`), поэтому висячие ссылки не образуются в обычной работе.
- Две операции пишут в две коллекции без транзакции, по очереди: аудит (`Audit`, затем `Lead`) и публикация MVP (`MvpProject`, затем `Lead`). Сбой между записями оставляет лид в рабочем статусе (`AUDITING`, `GENERATING`), откуда его возвращает повтор задачи или обработчик ошибки.

## 8. Роли доступа

Приложение никогда не подключается суперпользователем: API, воркеры, миграции и backfill-скрипты работают под `revamp_app` с встроенной ролью `readWrite` на базе `revamp` (REV-198). Локальный MongoDB запускается с включённой аутентификацией и `keyFile`, без логина база ничего не отдаёт.

| Пользователь | Роли | Для чего | Что не может |
| --- | --- | --- | --- |
| `revamp_app` | `readWrite` на `revamp` | API, воркеры, миграции (`MONGODB_URI`) | Не может `dropDatabase`, создавать пользователей, выдавать роли |
| `revamp_read` | `read` на `revamp` | Просмотр данных и отчёты | Ничего не пишет |
| `revamp_admin` | `dbAdmin`, `userAdmin` на `revamp` | Обслуживание индексов и пользователей | Не читает и не пишет данные коллекций |
| `revamp_root` | `root` на `admin` | Только чтобы создать трёх пользователей выше | Приложение его не использует |

Как это создаётся и проверяется:

1. `npm run setup`, `npm run dev` и `npm run docker:up` генерируют пароли `MONGO_*_PASSWORD` в `.env`, запускают `scripts/mongo/ensure-ready.js` в контейнере: скрипт инициирует `rs0` и создаёт или обновляет пользователей. Скрипт идемпотентен, пароли передаются через переменные окружения, а не аргументы команды.
2. `npm run db:check-roles` входит под каждым пользователем и проверяет права на работающей базе. Опасные права (`dropDatabase`, `createUser`, `grantRole`) он читает из привилегий пользователя, не пробуя выполнить.
3. В логах адрес подключения показывается только через `redactMongoUri`: пароль заменяется на `***` (тест `redact-uri.spec.ts`).

**Продакшен (MongoDB Atlas).** Те же роли на базе `revamp_prod`: `revamp_app` (`readWrite`), `revamp_read` (`read`), `revamp_admin` (`dbAdmin`). В Atlas нет `userAdmin` и root-пользователя, пользователями управляет сам Atlas. Секрет `MONGODB_URI` в окружении `production` на GitHub указывает на `revamp_app`, никогда не на администратора Atlas.

**Остаточный риск, стоящий упоминания при защите.** Встроенная роль `readWrite` включает удаление коллекций (`dropCollection`). Собственную роль без этого права отклонили в ADR: пришлось бы вручную перечислять каждое действие, которое используют Mongoose и приложение, а встроенные роли уже закрывают требование «не суперпользователь». Локальный порт `27017` публикуется на все интерфейсы хоста (`docker-compose.yml`), защитой служит аутентификация.

## 9. Миграции и инициализация (вместо DDL)

У MongoDB нет DDL: коллекции создаёт сама база при первой записи, а индексы строит Mongoose по схемам. Поэтому «скриптом создания схемы» в репозитории служат три вещи, лежащие в Git:

1. **Схемы и индексы** — `packages/db/src/models/*.model.ts` (разделы 4 и 6).
2. **Инициализация сервера** — `docker-compose.dev.yml` (MongoDB 7.0, `rs0`, `keyFile`) и `scripts/mongo/ensure-ready.js` (replica set и три пользователя, раздел 8). Одна команда поднимает базу с нуля: `npm run setup`.
3. **Миграции данных** — скрипты ниже.

Миграции запускаются под `revamp_app` (права `readWrite`), идемпотентны и имеют режим пробного прогона. Команды — `npm run <имя> --workspace=@revamp/api`.

| Скрипт (`apps/api/src/scripts`) | Тикет | Что делает | Режим по умолчанию |
| --- | --- | --- | --- |
| `migrate:lead-statuses` | REV-62 | Переводит лидов со старыми статусами (`PENDING`, `MVP_READY`, `AWAITING_APPROVAL`, `APPROVED`, `DISPATCHED`, `REPLIED`) на заменяющие статусы новой машины состояний | применяет; `-- --dry-run` только считает |
| `migrate:audit-vitals` | REV-102, REV-105 | Переименовывает `lighthouseMetrics` в `webVitals`, удаляет `speedIndex` (оценка, не измерение) и `fidOrInp` | применяет; `-- --dry-run` |
| `migrate:tenants` | REV-209 | Отдаёт лиды без студии одной организации (самой старой или заданной `--organization <id>`), а каждому MVP, кампании и событию даёт студию его лида; событие без лида остаётся без студии; если два лида одного бизнеса попали бы в одну студию (уникальный индекс `{ tenantId, businessId }`), пробный прогон перечисляет их, а `--apply` отказывается писать, пока дубликат не убран. До запуска ни одна студия не видит такие записи | пробный прогон, `-- --apply` пишет; повтор безопасен; до запуска API и воркеры печатают предупреждение |
| `migrate:businesses` | REV-208 | Даёт каждому лиду, созданному до разделения, общий `Business` его домена (лиды одного домена делят один, он создаётся по самому старому лиду) и каждому аудиту `businessId` его лида. Студию не назначает (это `migrate:tenants`, REV-209) | пробный прогон, `-- --apply` пишет; повтор безопасен; до запуска API и воркеры печатают предупреждение |
| `migrate:unique-lead-children` | REV-201 | Удаляет дубликаты MVP и кампаний по лиду и перестраивает `leadId_1` как уникальный. Оставляет MVP, на который указывает `previewUrl`, и кампанию с самым продвинутым статусом; нужно остановить воркеры | пробный прогон; `-- --apply` применяет |
| `backfill:lead-identity` | REV-35 | Нормализует `domain`, добавляет `phoneE164` и `source` у старых лидов, восстанавливает `externalId` | применяет; `-- --dry-run` |
| `backfill:stuck-audits` | REV-44 | Переводит лидов, застрявших в `AUDITING` после ошибки аудита, в `AUDIT_FAILED` с понятной причиной | применяет; `-- --dry-run` |

Логика миграции REV-201 находится в `packages/db/src/lead-children-migration.ts` и покрыта тестами на настоящем `mongod`: сухой прогон ничего не меняет, применение оставляет нужные записи, повторный запуск ничего не находит. Пока миграция не выполнена, API и воркеры при старте пишут предупреждение (`checkLeadChildIndexes`).

**Миграции при выкатке (REV-276).** С 13.12.2026 изменения схемы и данных, которые нужны новому релизу, добавляются в реестр `MIGRATIONS` (`packages/db/src/migrations.ts`). `deploy/deploy.sh` запускает их образом нового релиза (`node apps/api/dist/scripts/migrate.js --apply --release <тег>`) **до** переключения: при ошибке выкатка останавливается, старый релиз продолжает работать. Применённые миграции записываются в `schemamigrations` (раздел 4.23), поэтому каждая выполняется один раз. Правила: миграция только расширяет (добавляет поля, индексы, коллекции; ничего не удаляет и не переименовывает из того, что читает работающий релиз), потому что она идёт, пока старый релиз ещё обслуживает запросы, а откат возвращает старый код на уже изменённые данные; она идемпотентна; удаление — в следующем релизе; миграция, где нужно решение человека, остаётся ручным скриптом. Первая запись — `2026-12-13-create-indexes`: строит недостающие индексы всех моделей (`createIndexes`, ничего не удаляет). Пробный прогон: `npm run migrate --workspace=@revamp/api`, запись — `-- --apply`.

Скрипты из таблицы выше в реестр не входят: каждый — разовый перевод баз, созданных до своего тикета, и требует решения (организация, остановка воркеров, конфликты). Боевая база создана 02.12.2026 уже по текущей схеме, поэтому ни один из них к ней не применим.

## 10. Тестовые данные и справочники

**Демо-набор: `npm run db:seed` (REV-199).** Команда загружает в локальную базу студию `Demo Studio` с тремя учётными записями по ролям: `demo-owner@`, `demo-operator@` и `demo-viewer@revamp-demo.test` (общий пароль `demo-owner-password`, локальные тестовые записи, REV-206, REV-207; `--reset` не трогает настоящих пользователей) и фиксированный набор: 10 лидов с тегом `demo-seed` в статусах `QUEUED`, `AUDIT_FAILED`, `AUDITED` (×2), `NEEDS_APPROVAL`, `SENT`, `OPENED`, `CLICKED`, `ENGAGED`, `UNSUBSCRIBED`, их аудиты, 6 MVP (HTML загружается в MinIO), 6 кампаний и 15 событий. Пограничные случаи: лид без e-mail, аудит с неудавшимся замером и шаблонной критикой, неудавшийся аудит. Все домены и адреса — в зарезервированной зоне `.test`, поэтому отправить им письмо нельзя. Запись идёт через модели `@revamp/db` в одной транзакции с фиксированными `_id`: повторный запуск ничего не дублирует, `-- --reset` возвращает демо-документы в исходное состояние, чужие документы не трогаются. Скрипт отказывается работать с продакшеном и с нелокальной базой. Тест сверяет набор со схемами Mongoose и Zod и проверяет все ссылки. Каждый демо-лид (REV-208) имеет общий `Business` своего домена и принадлежит студии `Demo Studio` (`tenantId`; её же получают MVP, кампании и события, REV-209), аудиты несут `businessId`: свежий засев уже соответствует схеме после разделения, миграция не нужна.

**Экспорт и импорт:** `npm run db:dump` (архив `backups/<db>-<время>.archive.gz`) и `npm run db:restore -- <файл> [--drop]` запускают `mongodump` / `mongorestore` внутри контейнера под `revamp_app`.

Кроме того, тестовые данные есть в автотестах:

| Что | Где | Как используется |
| --- | --- | --- |
| Документы в тестах моделей (вымышленные бизнесы на `example.com`) | `packages/db/__tests__/models.spec.ts` | Проверяют обязательные поля, значения по умолчанию, `enum` и диапазоны |
| Настоящий `mongod` 7.0.14 в памяти (`mongodb-memory-server`, replica set) | `packages/db/src/testing/mongo-memory.ts`, `real-mongo.spec.ts` | Уникальные индексы, 20 параллельных upsert-ов, миграция REV-201 на данных с дубликатами; база создаётся и удаляется с каждым прогоном `npm test` |
| Записанные ответы модели и эталонная страница | `apps/workers/src/services/__tests__/fixtures/page-gen/` | Тесты генератора страниц без обращения к платным LLM |
| Сценарии на живом API | `scripts/e2e_live_scenarios.ts`, `scripts/crawl_live.ts` | Сквозной прогон по запущенному стеку и реальным сайтам |

**Справочники в базе не хранятся.** Замкнутые списки значений — ниши, статусы лида и кампании, типы событий, источники, языки оператора — заданы константами в коде (`LEAD_STATUSES`, `OPERATOR_LOCALES` и др. в `@revamp/shared-types`) и подхватываются схемами как `enum`. Поэтому скрипта «заполнения справочников» для этой системы не нужен: справочник нельзя забыть загрузить, он вшит в схему.

## 11. Персональные данные и маскирование

Система хранит контакты владельцев малого бизнеса (B2B) и следы просмотра писем. Публичная политика конфиденциальности (`docs/legal/privacy-notice.md`, страница `/privacy`), соглашение об обработке данных студией и платформой (`docs/legal/dpa.md`), реестр данных, сроки хранения и правила для Польши и Литвы — в [`privacy.md`](./privacy.md) (REV-176). Маскируются только IP-адреса и пароли в логах; контакты лидов хранятся открыто, и для этого нужен доступ по ролям.

| Данные | Где | Как защищены |
| --- | --- | --- |
| IP-адрес посетителя (открытие письма, клик) | `AnalyticsEvent.ipHash` | **Маскированы.** В базу пишется `HMAC-SHA256(ключ, ip)`, первые 32 символа (`hashTrackingIp` в `ip-hash.ts`, REV-296). Ключ выводится из `JWT_SECRET` под своей меткой, значения по умолчанию в коде нет; смена `JWT_SECRET` делает новые хэши несравнимыми со старыми. Сырой IP не сохраняется. Тесты: одинаковый IP — одинаковый хэш, разные IP — разные, пустой — пустая строка, другой секрет — другой хэш |
| Токен приглашения (REV-207) | `invitations.tokenHash` | **Хэширован.** В базе только SHA-256; токен показывается владельцу один раз и работает один раз. Адрес приглашённого (`email`) не маскируется |
| Пароль пользователя платформы (REV-206) | `users.passwordHash` | **Хэширован.** `scrypt` со случайной солью; сам пароль нигде не хранится и не логируется, API хэш не возвращает. E-mail и имя пользователя не маскируются |
| Пароль MongoDB в адресе подключения | логи API, воркеров, скриптов | **Маскирован.** `redactMongoUri` заменяет пароль на `***`; логировать адрес напрямую нельзя по правилам проекта |
| Геолокация оператора | `GET /discovery/reverse-geocode` | **Минимизированы.** Ответ ограничен уровнем города, улица оператора не возвращается и не хранится |
| Контакты бизнеса: `contactEmail`, `contactPhone`, `phoneE164`, `ownerName`, `recipientEmail`, `extractedContacts` | `leads`, `emailcampaigns`, `audits` | **Не маскированы.** Берутся из публичных источников (сайт бизнеса, карты), читаются приложением и оператором; доступ ограничен ролями и паролем на базу |
| Платёж за лот (REV-234) | `lotreservations`, `ledgerentries` | **Данные карты не хранятся.** Номер и срок карты вводит клиент прямо в Stripe; в базе только идентификаторы (`paymentIntentId`, `refundId`, `stripeEventId`), суммы и статусы. Клиентский секрет PaymentIntent не хранится и не логируется: он отдаётся один раз в ответе `POST /lots/{id}/reserve` и заново читается из Stripe при `GET /reservations/{id}` (только `owner` и `operator`). `userId` — идентификатор пользователя, наружу не отдаётся |
| Интерес студии (REV-236) | `interests` | **Личные данные студии, не бизнеса.** Платформа видит только счёт студий по нише и городу; идентификаторы студии, пользователя и интереса в ответ `GET /admin/demand` не входят. Город в ответе — самое раннее написание одной студии, видно только администраторам платформы. `createdBy` (id пользователя) наружу не отдаётся |
| `userAgent` | `analyticsevents` | **Не маскирован**, хранится как пришёл |
| Контакты в сгенерированной демо-странице | `MvpProject.page` | Модель пишет только плейсхолдеры (`{{phone}}`, `{{email}}`, `{{address}}`), реальные контакты подставляет код из проверенных данных, и модель никогда их не видит |

Есть и право на отказ: статус `UNSUBSCRIBED` достижим из любого состояния, конечен, и после него лид не получает писем. Письмо уходит только после ручного одобрения оператора.

**Слабые места, которые видно в коде:**

- ~~Для `analyticsevents` нет срока хранения.~~ С REV-294 TTL-индекс на `timestamp` (365 дней), TTL на `platformemails` (90 дней) и `privacyrequests` (3 года), ежедневная задача `retention-sweep` стирает неподтверждённые заявки владельцев, истёкшие согласия и лиды без активности 24 месяца. Роль `revamp_read` по-прежнему видит контакты без маски.
- ~~Операции «анонимизировать лида по запросу» нет.~~ Есть с REV-295: вкладка Privacy на странице администратора и модуль `privacy` в `@revamp/db` (поиск, выгрузка, стирание; журнал `privacyrequests` хранит только HMAC субъекта).

## 12. Соответствие требованиям сдачи

Почти все пункты закрыты; маскирование персональных данных частичное (раздел 11).

| Требование | Статус | Где и что добавить |
| --- | --- | --- |
| Репозиторий с доступом на чтение и README | Есть | Репозиторий публичный. README описывает запуск, роли и миграции, но модель данных описана только одной строкой в схеме каталогов: стоит добавить раздел «Database» со ссылкой на этот документ |
| Ключи и пароли не в репозитории | Есть для БД | `.env` в `.gitignore`, пароли MongoDB генерируются. Но в `docker-compose.dev.yml` и `.env.example` лежат локальные учётные данные MinIO `minioadmin` / `minioadmin`; это не база, но проверяющий может заметить, стоит пояснить, что это дефолт для разработки |
| Словарь данных | Есть | Раздел 4: каждое поле с типом, обязательностью и ограничениями, поля `Mixed` и их Zod-схемы (4.6), ожидания к качеству данных (4.7). Полноту проверяет `npm run docs:check-dictionary` |
| Нормализация | Есть | Раздел 2.1: как 1НФ–3НФ применяются к документной базе, правило «встраивать или ссылаться», каждая денормализация с причиной; журнал платежей остаётся в MongoDB (REV-180) |
| Логическая схема | Есть | Раздел 5: ER-диаграмма всех 21 коллекции со всеми полями-ссылками и кратностями, полноту проверяет `npm run docs:check-dictionary` (REV-180); диаграмма с полями в `blueprint.md` §4 |
| DDL или миграции в Git | Есть | Схемы `packages/db`, `ensure-ready.js`, пять миграционных скриптов (раздел 9) |
| Обоснование MongoDB, коллекции, индексы, связи | Есть | Разделы 2, 3 и 6; ADR 2 в `research.md` |
| Ключи, ограничения, роли; не суперпользователь | Есть | Разделы 7 и 8; проверка `npm run db:check-roles` |
| Тестовые данные и скрипты заполнения справочников | Есть | Раздел 10: `npm run db:seed` (демо-набор), `db:dump` / `db:restore`; справочники зашиты в код как `enum` |
| Индексы с обоснованием | Есть | Раздел 6: каждый из 74 индексов с запросом, который он обслуживает, или с причиной, почему запроса нет; раздел 6.1: каждый проверен `explain` на настоящем `mongod`, тест-страж и `docs:check-dictionary` не дают списку разойтись с кодом (REV-180) |
| Маскирование персональных данных | Частично | HMAC IP с секретным ключом (REV-296), пароль в адресе подключения и адрес получателя в логах маскируются (`redactMongoUri`, `maskEmail`, REV-297, тест-страж `log-guard.spec.ts`); контакты лидов и `userAgent` не маскируются (раздел 11) |
