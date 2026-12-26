# Containerization expertise: Revamp — контейнеризация

22 ноября 2026

Документ для экспертной оценки критерия **Containerization** (`04e-infrastructure/containerization.md`). Состояние на `main` (`ece9e8f`); цифры измерены локально командой `docker build` (Docker 29.7.2, холодная сборка с кэшем базовых образов). Закрытие пробелов ведётся тикетами REV-217…220; после их закрытия раздел 7 нужно перемерить.

## 1. Что есть

| Артефакт | Файл | Назначение |
| --- | --- | --- |
| Dockerfile API | `apps/api/Dockerfile` | Multi-stage, финальный слой `node:22.24.0-alpine` без npm, `apk upgrade` при сборке (REV-291: исправления Alpine, которых ещё нет в образе Node, например BusyBox CVE-2026-124747), `npm prune --omit=dev`, `USER node`, `HEALTHCHECK` |
| Dockerfile workers | `apps/workers/Dockerfile` | Multi-stage, финальный слой `node:22.24.0-bookworm-slim` + headless-shell Chromium установленного Playwright, без npm, `apt-get upgrade` при сборке (REV-267) |
| Dockerfile dashboard | `apps/dashboard/Dockerfile` | Сборка Vite, раздача `nginxinc/nginx-unprivileged:1.30.6-alpine` с `apk upgrade` при сборке (REV-267; non-root, порт 8080), `HEALTHCHECK` |
| Compose для разработки | `docker-compose.dev.yml` (до REV-304 — `docker-compose.yml`) | MongoDB 7.0 (replica set, ключ в томе), Redis 7.2, MinIO + `minio-init`; тома, healthcheck, `restart` |
| Compose для продакшена | `docker-compose.prod.yml` | api, workers, dashboard, nginx (TLS), certbot, свои MongoDB, Redis и MinIO на внутренней сети `data` (REV-211); сеть `revamp-prod-net` |
| Скрипт развёртывания | `deploy/deploy.sh` | Проверки, сборка, запуск, проба `/api/v1/health` |
| CI | `.github/workflows/ci.yml` | Сборка образов и деплой после зелёных проверок (REV-177) |
| Переменные | `.env.example`, `.env.production.example` | Образцы значений без секретов |

## 2. Размеры и время

| Образ | До (22.11) | После REV-217 | Лимит критерия | Пользователь после |
| --- | --- | --- | --- | --- |
| api | 198 MB, 60 с | 192 MB, 22 с | < 1 GB | `node` (1000) |
| dashboard | 57.6 MB, 64 с (root) | 57.6 MB, 29 с | < 500 MB | `nginx` (101), порт 8080 |
| workers | **3.27 GB**, 100 с (root) | **958 MB**, 90 с | < 1 GB | `node` (1000) |

Время — холодная сборка с кэшем базовых образов на загруженной машине (load average 14–50), поэтому цифры ориентировочные. Workers: `node:22-bookworm-slim` + один headless-shell Chromium версии установленного Playwright (раньше — образ Playwright 1.49 и вторая установка браузера для 1.63). Проверено в образе под пользователем `node`: Chromium запускается с флагами приложения и делает снимок, `sharp` загружается, healthcheck (файл heartbeat, `apps/workers/src/services/heartbeat.ts`) проходит со свежим файлом и падает без него.

## 3. Соответствие минимальным требованиям (оценка 5)

| Требование | Статус | Комментарий |
| --- | --- | --- |
| Отдельный Dockerfile на сервис | Есть | три приложения; БД, Redis, MinIO — официальные образы |
| Порядок слоёв | Есть | сначала `package*.json` и `npm ci`, затем исходники |
| `.dockerignore` | Есть (REV-217) | корневой файл исключает `node_modules`, `dist`, `.git`, `.env*`, тесты, документы; тест в `deployment.spec.ts` |
| ENV вместо хардкода | Есть (REV-218) | приложения читают `.env`; MinIO в dev-файле берёт `S3_ACCESS_KEY`/`S3_SECRET_KEY` из `.env`, в полном стеке `docker-compose.yml` (REV-304) секретов в переменных нет: одноразовый `secrets-init` пишет их в том `stack_secrets` (из `.stack-secrets/` или генерирует), `.env` необязателен |
| Тома для данных | Есть | `mongo_data`, `mongo_config`, `redis_data`, `minio_data`, тома certbot |
| EXPOSE | Есть (REV-264) | api 4000, dashboard 8080, workers 9101 (порт метрик Prometheus, `METRICS_PORT`; только внутри сети compose, наружу не публикуется) |
| Размер образов | Есть (REV-217, REV-265, REV-305) | Бюджеты в `scripts/lib/docker-size.mjs` (api 300, workers 1000, dashboard 100 MB, десятичные), проверка `npm run docker:size` в джобе CI `Stack test` после `stack:test`: падает при превышении или отсутствии образа, предупреждает при запасе < 10 %. Меряется сумма размеров файлов экспортированного образа (`docker export`) — одна и та же величина на overlay2 и containerd (`inspect .Size` на containerd — сжатый размер, `docker history` — занятые блоки). REV-305 убрал из workers программный OpenGL Mesa (`libgl1-mesa-dri`, `libllvm15`, `libz3-4` и зависимые), ffmpeg Playwright и musl/wasm-сборки sharp: 963 → 773 MB (arm64), в CI amd64 — api 222.2, workers 927.1, dashboard 64.5 MB (26.12.2026); REV-309 убрал ещё `libxml2` и `libicu72` (их загружал только `libllvm15`; node и headless shell несут свой ICU): workers 733.8 MB (arm64), 888.2 MB в CI amd64, запас 111.8 MB, без предупреждения; скриншоты, axe, LCP, WebGL и sharp проверены в образе. README «Image size budgets (REV-305)» |
| Очистка кэша, без лишних инструментов | Есть (REV-217) | `curl` убран из API (healthcheck на Node), Chromium ставится один раз, apt-списки удаляются в том же слое |
| Multi-stage | Есть | во всех трёх |
| Нет секретов в образах | Есть | секреты — только через `env_file` / `.env` (не в git) |
| Non-root | Есть (REV-217, REV-270) | api и workers — `node`, dashboard — `nginx` (unprivileged, порт 8080). Под root с обоснованием в README (столбец «Runs as / why»): одноразовые `minio-volume` и `mongo-init`, стартовая фаза `mongo` и `redis` (передают права своему пользователю), мастер prod-`nginx` (порты 80/443, сертификаты), `certbot` (владеет томом сертификатов). Все контейнеры — `no-new-privileges` и `cap_drop: ALL`; возвращены только доказанно нужные capabilities, у каждой в комментарии — сбой без неё |
| Версии образов, не `latest` | Есть (REV-217, REV-270) | все сторонние образы закреплены до патч-версии с тем же digest, что у прежнего плавающего тега: `mongo:7.0.50`, `redis:7.2.17-alpine`, `nginx:1.30.9-alpine`, `nginx-unprivileged:1.30.6-alpine`, `node:22.24.0-alpine` / `-bookworm-slim`; MinIO по digest, certbot `v5.11.0`, prometheus `v3.17.0` (обновлены в REV-267 по результатам сканирования); свои образы `revamp-<app>:<коммит>`. Таблица digest и порядок обновления — README «Image versions and bumping»; тест отклоняет плавающий тег |
| `docker-compose.yml`, всё поднимается одной командой | Есть (REV-218, REV-304) | корневой `docker-compose.yml` (проект `revamp-stack`, до REV-304 — `docker-compose.full.yml`): secrets-init, mongo, mongo-init, redis, minio, minio-init, api, workers, dashboard. На чистой машине с одним Docker: `docker compose up -d --build --wait` (без `.env`, `.stack-secrets/` и Node); `npm run stack:up` — помощник, который ещё и берёт значения из `.env` |
| `depends_on` | Есть | `workers` ждёт здоровый `api`, `minio-init` ждёт `minio` |
| Изолированные сети | Есть (REV-218) | `frontend` (dashboard, api) и `backend` (api, workers, mongo, redis, minio); БД без портов на хосте, api и dashboard — только на 127.0.0.1; dev-файл с открытыми портами остаётся для `npm run dev` |
| Тома для БД и загрузок | Есть | |
| `.env` и `.env.example` | Есть | |
| README: запуск | Есть | `npm run setup`, `npm run dev`, `docker:up` |
| Описание образов, таблица ENV, диаграмма, ресурсы | Есть (REV-219) | раздел «Containers» в README репозитория: диаграмма Mermaid, таблицы образов и контейнеров, таблица всех переменных окружения (тест `deploy/__tests__/container-docs.spec.ts` падает при расхождении с `.env.example`, `.env.production.example` и полным стеком), ресурсы, кэш слоёв, `npm run docker:prune`. Описание каждого контейнера (REV-265): переменные окружения и healthcheck (команда, интервал, start period) в таблице контейнеров, тест сверяет их с compose-файлами и Dockerfile |

Сводная таблица для проверяющего (REV-264): README репозитория, «Criterion traceability (Containers)» в конце раздела Containers, 70 строк — по одной на каждую строку критерия (минимум, максимум, ограничения, оформление), у каждой статус, существующие файлы и команда проверки. Итог 12.12.2026: 65 Done, 5 Partly (лимит размера образа не проверяется автоматически; workers не на Alpine; пароли MongoDB и MinIO полного стека из env; нет правил по портам внутри сети; `minioadmin` по умолчанию в dev-файле), 0 Not done. Тест `deploy/__tests__/container-docs.spec.ts` падает, если пропала строка критерия, путь не существует или у строки нет команды проверки. С 26.12.2026 (REV-305) лимит размера образа проверяется автоматически (`npm run docker:size`), строка «Image size limits» — Done.

## 4. Максимальные требования (оценка 10)

| Пункт | Статус |
| --- | --- |
| Healthcheck у каждого контейнера | Есть (REV-217, REV-270): mongo, redis, minio, api, dashboard, workers; prometheus (`/-/healthy`), prod-`nginx` (`nginx -t` и запрос к серверу здоровья на `127.0.0.1:8081` внутри контейнера, снаружи недоступен), `certbot` (файл-пульс после каждой попытки продления, моложе 13 ч); тест падает на долгоживущем сервисе без healthcheck |
| Лимиты ресурсов | Есть в `docker-compose.yml` (вся система; REV-218): api 512 MB/1 CPU, workers 2 GB/2, dashboard 128 MB/0.5, mongo 1 GB/1, minio 512 MB/0.5, redis 256 MB/0.5; в prod-файле (REV-310, сервер 2 vCPU) у каждого сервиса память и CPU, ни один не выше 1.5 vCPU: workers 1.5, mongo 1.0, api 0.75, minio, nginx и одноразовые 0.5, redis, dashboard, certbot 0.25; тест `deployment.spec.ts` закрепляет значения. Замер на копии стека, закреплённой на 2 CPU: аудит 69.2 с с лимитом и 68.8 с без него, health p50 4.0 и 3.6 мс — выигрыша не видно, лимит — страховка от тяжёлой страницы или параллельных аудитов |
| Graceful shutdown | **Есть:** API (`apps/api/src/shutdown.ts`, лимит 8 с, `stop_grace_period: 15s`, закрывает сервер, очереди, Redis, MongoDB, тесты) и workers (REV-270: `apps/workers/src/shutdown.ts` даёт активным задачам доработать до `WORKERS_SHUTDOWN_TIMEOUT_MS`, по умолчанию 50 с, при `stop_grace_period: 60s`; оставшиеся закрываются принудительно, и BullMQ возвращает их задачи в очередь; Chromium не гасится по SIGTERM). Проверено 11.12.2026 на отдельном проекте: остановка во время аудита — 22.4 с, код 0, задача завершилась своим путём; принудительно (5 с) — 5.2 с, код 0, задача после рестарта выполнена заново. mongo 30 с, redis, minio, nginx 15 с. REV-306: явный `stop_grace_period` у каждого долгоживущего сервиса (dashboard, certbot, cAdvisor, docker-socket-proxy 10 с; Grafana, Alloy 15 с; Prometheus, Loki 30 с), тест `deployment.spec.ts` падает без него; измерено в простое (нагрузка 12–17): все остановки ≤ 1.2 с с кодом 0 (mongo — `mongod shutdown complete`), certbot — код 143 от прерванного `wait`; таблица в README «Stop grace periods (REV-306)» |
| Автоперезапуск | Есть: `restart: always` / `unless-stopped` |
| JSON-логи | Есть (REV-220): `configureLogging` (`packages/db/src/observability`) превращает каждый `console.*` в одну JSON-строку (`time`, `level`, `service`, `component`, `msg`) в production или при `LOG_FORMAT=json`; API пишет по строке на запрос с `requestId` (заголовок `X-Request-Id` принимается и возвращается), `route`, `status`, `durationMs`, без query-строки; stdout/stderr, ротация `json-file` |
| Alpine/distroless | Частично: api и dashboard на Alpine, workers нужен glibc и Chromium |
| Кастомный базовый образ, условное кэширование, очистка старых образов | Есть (REV-266): общий базовый образ `revamp-node-base` (`docker/base/Dockerfile`: весь workspace после `npm ci` и собранные `shared-types`, `validation`, `db`) в двух вариантах по libc (`alpine` для API и сборщика dashboard, `bookworm` для workers: `sharp` и `msgpackr-extract` ставят нативные сборки под libc). Тег `<вариант>-<хеш>`: sha256 lockfile, манифестов, пакетов, Dockerfile и дайджестов образов Node; `npm run docker:base` и CI пересобирают базу только при новом хеше, CI берёт готовую из GHCR. Продакшен-зависимости отсекаются в стадии `prod-deps`, не читающей исходники приложения: правка кода не трогает ни один слой зависимостей. Очистка: `npm run docker:prune` (оставляет два новейших образа на репозиторий и вариант и всё, что использует контейнер), `deploy.sh` на сервере, джоба `Image retention` в GHCR |
| Compose для dev/test/prod, override | Есть (REV-220, REV-268): `docker-compose.dev.yml` (инфраструктура для `npm run dev`), `docker-compose.yml` (вся система; имена с REV-304), `docker-compose.test.yml` (override тестовой среды: без `.env` и ключей LLM, секреты из временного каталога через `secrets-init`, тома данных в tmpfs, том секретов — обычный, удаляется `down -v`, smoke-контейнер; `npm run stack:test` поднимает стек, проверяет восемь шагов и удаляет его, джоба CI `Stack test` на каждом PR), `docker-compose.debug.yml` (override), `docker-compose.prod.yml`. Общие части MongoDB, Redis и MinIO — в `docker/compose/data-services.yml` (`extends`); отрендеренный `docker compose config` всех сред до и после выноса совпал |
| Secrets (Docker secrets / vault) | Есть (REV-220, REV-304): переменные `NAME_FILE` читают секрет из файла (`loadFileSecrets`). В полном стеке одноразовый `secrets-init` пишет все секреты в том `stack_secrets`, каждому читателю — свой каталог (0500, его uid; файлы 0400): `app/` (api, workers), `mongo/` (mongo-init), `minio/` (MinIO, minio-init), `grafana/`; значения берутся из `.stack-secrets/` (`npm run stack:up`) или генерируются, готовый том не перезаписывается; MongoDB и MinIO читают пароли из файлов, в окружении контейнеров секретов нет; production — пять секретов через `deploy/prepare-secrets.sh` и env-файл без них. Проверено: `docker inspect` api и workers не содержит ни JWT-секрета, ни пароля MongoDB, ни S3-секрета. Не проверено на реальном сервере (REV-211) |
| Network policies | Частично: prod-сеть изолирована, `expose` вместо `ports` для api и dashboard |
| Prometheus, debug-режим | Есть (REV-220): `GET /metrics` у API и workers (HTTP, очереди BullMQ, задачи, процесс, event loop), опциональный профиль `monitoring` с Prometheus (обе цели `up`); `docker-compose.debug.yml` и `npm run stack:up -- --debug` открывают инспектор Node на 127.0.0.1:9229/9230 (проверено). Централизованные логи и метрики контейнеров (REV-269), в том же профиле: Loki (хранение 72 ч), Grafana Alloy (собирает JSON-логи только контейнеров этого compose-проекта, метки `service`, `level`, `component`), cAdvisor (CPU, память против лимита, сеть, перезапуски; Prometheus оставляет только серии проекта), Grafana (вход обязателен, пароль администратора — Docker secret, два дашборда: Containers и Logs). Docker API — только через `docker-socket-proxy` (чтение, `POST: "0"`, внутренняя сеть `monitoring-docker`); `docker.sock` больше никто не монтирует, `privileged` нет. В продакшене профиль не запускается: на сервере 4 ГБ нет места (README) |

| Образы без известных CVE | Есть (REV-267): `npm run docker:scan` — Trivy `0.77.0` (закреплён по digest) по трём образам приложения (через `docker save`, без сокета Docker) и всем сторонним образам compose-файлов и `docker/loki/Dockerfile`, 15 образов. Падает на HIGH/CRITICAL с исправленной версией без действующего исключения; ошибка Trivy (сеть, диск) — провал, не «0 находок». Исключения — `security/image-scan-ignore.yml`: один точный CVE/GHSA, причина, срок не более 180 дней, тест отклоняет нарушение. В CI — последний шаг обязательной джобы `Stack test` (сканирует уже собранные образы `:test`, около 70 с) и еженедельный запуск по понедельникам. С REV-288 находка или ошибка сканирования стороннего образа в PR, push в `main` и ручном запуске — только предупреждение (`--third-party warn`: аннотация `::warning` и отдельный раздел сводки), потому что исправить её может только пересборка у поставщика; падает на ней лишь еженедельный запуск (`--third-party fail`). Образы приложения проваливают проверку всегда; локальный запуск по умолчанию строгий. Первое сканирование 11.12.2026: 430 исправимых находок; закрыты обновлением Redis 7.0.15 → 7.2.17 (7.0 снят с поддержки), nginx 1.27.5 → 1.30.9, nginx-unprivileged → 1.30.6, certbot v5.11.0, Prometheus v3.17.0, новый digest MinIO, удалением npm/npx/corepack из образов API и workers, обновлением пакетов ОС при сборке workers и dashboard; 73 исключения с причинами (срок 90 дней). Остаются 120 неисправленных находок в workers (только отчёт). Обновления проверены `stack:test` и prod-файлом на отдельном проекте |

## 5. Известные риски

* Dev-файл `docker-compose.dev.yml` без обёртки `npm run docker:up` оставляет MongoDB без пользователей и replica set (README, AGENTS.md); полный стек `docker-compose.yml` делает это init-сервисом `mongo-init`.
* В полном стеке ссылки предпросмотра MVP используют адрес MinIO внутри сети (`http://minio:9000`) и недоступны из браузера без публичного `S3_ENDPOINT`.
* Prod-файл держит свои MongoDB, Redis и MinIO на внутренней сети `data` (REV-211); управляемые облачные сервисы не используются.
* `OPERATOR_NOTIFY_EMAIL` и `TRACKING_BASE_URL` есть в шаблонах окружения, но код их не читает (отмечено в таблице README).
* Профиль `monitoring` (Loki, Grafana, cAdvisor) работает только в локальном полном стеке; в продакшене его нет из-за памяти сервера. Ошибка авторизации до сопоставления маршрута попадает в метрики с `route="unmatched"` (метка ограничена по построению).
* Redis 7.2 пишет RDB формата 11, который 7.0 не читает: откат на 7.0 возможен только с пустым томом `redis_data` (очереди и токены теряются); откат `deploy.sh` меняет только образы приложений и этого не делает (REV-267).
* Образы workers и dashboard ставят обновления ОС при сборке (REV-267): повторная сборка с теми же тегами может дать другие пакеты.
* Продакшен-сервер работает с 02.12.2026 (https://2-29-178-216.sslip.io, REV-211): один сервер с 4 ГБ памяти держит и приложения, и MongoDB, Redis, MinIO; образы собирает CI и хранит GHCR. В простое занято около 1 ГБ; под аудитом в тестовом стеке пик — 2.3 GiB (REV-265, на сервере не измерялось). Резервные копии лежат на том же сервере.

## 6. План закрытия

| Тикет | Что закрывает | Влияние на оценку |
| --- | --- | --- |
| REV-217 (сделано, PR #138) | `.dockerignore`, non-root, workers < 1 GB, healthcheck workers, закреплённые версии | убирает нарушения минимума (критично) |
| REV-218 (сделано, PR #139) | один `npm run stack:up`, сети, секреты из `.env`, лимиты | убирает нарушение минимума |
| REV-310 (сделано, PR #249) | CPU-лимит у каждого сервиса prod-файла, ни один не может занять оба vCPU | закрывает рекомендацию B2.2 ревью |
| REV-309 (сделано, PR #248) | workers без `libicu72` и `libxml2`: −38.9 MB, 888.2 MB из 1000 на amd64 | запас под бюджетом размера, CI больше не предупреждает |
| REV-308 (сделано, PR #247) | MinIO на актуальном дайджесте Chainguard (RELEASE.2026-12-21): 0 исправимых HIGH/CRITICAL, еженедельное сканирование снова проходит; проверено обновление на существующем томе | зелёный `main` в плановом прогоне |
| REV-305 (сделано, PR #246) | бюджеты размера образов с проверкой в CI, workers без Mesa, ffmpeg и лишних сборок sharp | закрывает «Image size limits» (было «частично») |
| REV-306 (сделано, PR #245) | явный `stop_grace_period` у всех долгоживущих сервисов, тест и таблица замеров в README | отвечает на вопрос защиты о `docker stop` |
| REV-304 (сделано, PR #243) | корневой `docker-compose.yml` — вся система, dev-инфраструктура в `docker-compose.dev.yml`; `docker compose up` на чистой машине только с Docker, секреты генерирует `secrets-init` | закрывает A2.1 и A2.2 из ревью Containerization |
| REV-219 (сделано, PR #140) | README: образы, ENV, диаграмма, ресурсы, метрики | закрывает пункт документации минимума |
| REV-220 (сделано, PR #141) | JSON-логи, `/metrics`, override-файлы, Docker secrets, debug | путь к 8–10 |
| REV-266 (сделано, PR #184, #186) | общий базовый образ, пересборка по хешу, очистка образов локально и в GHCR | пункты «Advanced Optimization» максимума |
| REV-269 (сделано, PR #189) | Loki, Alloy, cAdvisor, Grafana в профиле `monitoring` за прокси Docker API только для чтения | «Monitoring and Debugging» максимума: централизованные логи, метрики контейнеров |
| REV-270 (сделано, PR #187) | `stop_grace_period`, дренаж задач workers, `no-new-privileges`, `cap_drop: ALL`, read-only ФС, патч-пины, healthcheck nginx/certbot/prometheus | «Production-ready Features» и ограничения по безопасности |
| REV-267 (сделано, PR #190) | сканирование образов Trivy локально и в CI, обновление образов с CVE, файл исключений со сроком | «нет образов с известными CVE» минимума |
| REV-265 (сделано, PR #192) | ENV и healthcheck каждого контейнера, `npm run stack:metrics`: сборка до/после, холодный старт, нагрузка под аудитом | пункты «Container Descriptions» и «Metrics» оформления |
| REV-264 (сделано, PR #193) | таблица «критерий → где → как проверить» в README, тест путей, `EXPOSE 9101` у workers | сопроводительная таблица письма о сдаче |
| REV-268 (сделано, PR #185) | test-compose со smoke-прогоном, общий файл сервисов данных, джоба `Stack test` | пункт «Extended Configuration» максимума |

## 7. Метрики для защиты

Наблюдаемость (REV-220, измерено 23.11.2026): стек с профилем `monitoring` — API и workers отдают метрики, Prometheus видит обе цели `up`; запрос с `X-Request-Id: trace-abc-1` возвращает тот же заголовок и пишет JSON-строку `request`; инспектор отвечает на 9229 и 9230.

Полный стек (`npm run stack:up`, измерено 22.11.2026): первый запуск с тремя сборками образов при тёплом кэше слоёв — 123 с; запуск с пустых томов при готовых образах — 31 с; в простое все контейнеры вместе около 390 MB (workers 125, mongo 125, minio 73, api 41, dashboard 12, redis 10 MB); остановка workers и api по SIGTERM — код выхода 0 за 0.3 с.

Сборка трёх образов (REV-266, измерено 10.12.2026, Docker Desktop, отдельный buildx-builder, `docker compose build api workers dashboard`): холодная — 190.7 с до и 186.6 с после (вместе с обоими вариантами базы); тёплая после правки одной строки в `apps/api/src/index.ts` — 60.5 с до и 19.5 с после (`npm ci`, сборка пакетов, `prod-deps` и слой Playwright — `CACHED`). Размеры не выросли: api 216 MB, workers 979 MB, dashboard 59.8 MB до и после. Тестовая среда (REV-268): `npm run stack:test` — 241 с при холодных слоях и высокой загрузке машины, сам smoke-контейнер — 2.6 с; в CI джоба `Stack test` — около 3 мин.

Измерено скриптом `npm run stack:metrics` (REV-265, 12.12.2026, Apple M1 Pro 16 GB, Docker Desktop 8 CPU / 7.65 GiB; «до» — сборка коммита `ece9e8f` перед REV-217, каждый образ на свежем buildx-builder):

| Образ | Размер до | Размер после | Холодная сборка до | Холодная сборка | Тёплая сборка |
| --- | --- | --- | --- | --- | --- |
| api | 198 MB | 216 MB | 62 с | 116 с | 12.4 с |
| workers | 3.27 GB | 1.02 GB | 241 с | 165 с | 20.7 с |
| dashboard | 57.6 MB | 84.6 MB | 76 с | 116 с | 25.4 с |

Холодная сборка «после» включает сборку общей базы (весь `npm ci` workspace), поэтому api и dashboard собираются с нуля дольше; выигрыш — тёплые сборки и сборки с готовой базой (CI берёт её из GHCR). Dashboard вырос из-за `apk upgrade` (14.5 MB, исправления CVE, REV-267) и большего `dist` (10.1 MB). Холодный старт стека с пустых томов — 29.8 с. Память в простое — 1365 MiB (тестовый стек на tmpfs-томах, их данные считаются памятью контейнера), пик во время одного аудита — 2278 MiB; workers — 957 MiB и 160 % CPU при лимите 2 GiB (аудит без ключа модели: Chromium, sharp и загрузки отработали полностью, критика дизайна — нет).
