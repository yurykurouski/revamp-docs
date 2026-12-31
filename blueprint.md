# Архитектурный Блюпринт: SaaS-система автоматизированного аудита и редизайна сайтов локального бизнеса (Revamp SaaS)

---

## 1. Введение и концепция системы

### 1.1. Назначение системы
Платформа предназначена для автоматизации B2B-лидогенерации и предпродажной подготовки (cold outreach) для веб-агентств, дизайн-студий и фрилансеров. Система находит или принимает на вход сайты локальных бизнесов (стоматологии, автосервисы, юридические конторы, салоны красоты и др.), выполняет глубокий многоуровневый аудит, автоматически синтезирует современный интерактивный MVP-редизайн с сохранением ДНК исходного бренда и готовит гиперперсонализированное коммерческое предложение с интерактивным демо.

Ключевой дифференциатор: **Human-In-The-Loop (HITL)** — перед отправкой письма оператор видит аудит, скриншоты «до/после», сгенерированный лендинг и персонализированный текст в удобном React/MUI дашборде и может подтвердить отправку или внести правки в один клик.

```mermaid
flowchart LR
    A0[Поиск по картам: OSM / Google Places] -->|Ревью и импорт оператором| A[Лиды]
    A1[Ручной ввод URL] --> A
    A --> B[Агент аудита]
    B -->|Сырые метрики + Скриншоты + Контент сайта| C[Модуль генерации MVP]
    C -->|Готовое демо + Превью| D[React + MUI Дашборд]
    D -->|HITL: Ручной аппрув / Правка| E[Модуль аутрича]
    E -->|Персонализированный email| F[Клиент / Лид]
    F -->|Клик на демо-версию| G[Трекинг активности и конверсий]
    G --> D
```

---

## 2. Общая архитектура и стек технологий

```mermaid
graph TB
    subgraph Frontend [Клиентская часть - React Dashboard]
        UI[React 18/19 + Vite]
        MUI[Material UI v9]
        Router[React Router 6]
        Query[TanStack React Query]
        State[Zustand Store]
    end

    subgraph API [Бэкенд-инфраструктура - Node.js / Express]
        Gateway[Express REST API Gateway]
        Auth[JWT + RBAC Auth Middleware]
        Controllers[API Controllers]
        Queues[BullMQ Job Producers]
    end

    subgraph Workers [Фоновые воркеры / Очереди задач]
        W_Disc[Discovery Worker: OSM Overpass/Nominatim, Google Places]
        W_Audit[Audit Worker: Playwright + Cookie Consent + Axe + Vitals + Site Content]
        W_AI[AI Worker: MvpPageGenerator через LlmClient + checkMvpPage]
        W_Gen[Deploy Worker: finishMvpPage + проверки + S3]
        W_Page[MVP Page Worker: изменение, цвета и шрифты, восстановление]
        W_Mail[Email Worker: имитация отправки от отправителя студии, REV-221]
    end

    subgraph Data [Хранилище данных и кэш]
        Mongo[(MongoDB: Atlas / Cluster)]
        Redis[(Redis: BullMQ + LLM capabilities)]
        S3[(S3-compatible Object Storage)]
    end

    subgraph External [Внешние сервисы]
        Maps[OSM Nominatim / Overpass, Google Places API New]
        LLM[Anthropic / OpenAI / Gemini API]
        CLI[Локальный Claude Code CLI на хосте воркеров]
    end

    UI --> Gateway
    Gateway --> Controllers
    Controllers --> Queues
    Queues --> Redis
    Redis --> Workers
    Workers --> Mongo
    Workers --> S3
    Controllers --> Mongo
    W_Disc --> Maps
    W_AI --> LLM
    W_AI --> CLI
    W_Gen --> LLM
    W_Page --> LLM
    Controllers -->|reverse-geocode| Maps
```

> Воркеры раз в 60 секунд публикуют в Redis (`revamp:llm-capabilities`, TTL 180 с) список LLM-провайдеров, которые они могут запустить (есть API-ключ, найден бинарник `claude`). API читает этот ключ для `GET /mvp/providers`, поскольку ключи и CLI живут на хосте воркеров, а не API (REV-32).

### Стек технологий:
* **Backend:** Node.js (v20+ LTS, TypeScript), Express.js.
* **База данных:** MongoDB (Mongoose ODM), реплика-сет, транзакции для операций статусов. Схемы — в общем пакете `@revamp/db`, который используют API и воркеры (REV-48).
* **Очереди и кэш:** Redis (v7+) + BullMQ (для отказоустойчивой асинхронной обработки тяжелых задач браузера и LLM).
* **Headless Browser & Аудит:** Playwright (Chromium), `@axe-core/playwright`, замеры Core Web Vitals в браузере, `happy-dom` для разбора HTML сгенерированного MVP.
* **Поиск бизнесов (Discovery):** OpenStreetMap (Nominatim + Overpass, без ключа, ODbL) и Google Places API (New) Text Search (по ключу).
* **AI & LLM:** единый `LlmClient` для Anthropic, OpenAI, Gemini и локального Claude Code CLI; каталог провайдеров и моделей — в `@revamp/shared-types` (`LLM_PROVIDER_CATALOG`). Оператор выбирает провайдера и модель для каждой генерации MVP. Страницу MVP (HTML и CSS) пишет модель, но контакты подставляет, ответ проверяет и неподтвержденные факты помечает код (REV-135); метрики и контакты LLM не вычисляет.
* **Фронтенд:** React (v18+), TypeScript, Vite, Material UI (MUI v9), TanStack Query, Zustand, i18next (en, ru, be, pl, lt).
* **Email & Deliverability:** каждая студия пишет от своего отправителя (имя и адрес задает владелец в настройках, US18, REV-221); платформа от своего имени не пишет (BA 2.4, US17 — Won't). Доставка в дипломной сборке **имитируется**: воркер проходит все проверки реальной отправки (HITL, студия, захват кампании, DNS-проверка MX), собирает итоговое письмо (заголовки отписки, футер, пиксель отслеживания) и сохраняет его в `EmailCampaign.outbox` с `deliveryMode: 'SIMULATED'`; наружу ничего не уходит. Подключение реального ящика студии (Gmail OAuth или SMTP) — будущая работа.
* **Хостинг MVP-демо:** AWS S3 / Cloudflare R2 + CloudFront / Wildcard-поддомены (`*.preview.revampsaas.io`).
* **CI/CD (REV-177, REV-271):** GitHub Actions (`.github/workflows/ci.yml`). Гейты — три параллельные задачи (REV-274): `Audit, format, lint, typecheck` (`npm audit`, Prettier, `build:packages`, `typecheck`, `lint`), `Test` (`test:coverage` с порогом 70 %) и `Build` (`build`, артефакт `build-output` на 14 дней); задача `Gates` собирает их результаты (`if: always()`, проходит только когда все три успешны). Рядом `Stack test` (`npm run stack:test` и сканирование образов Trivy, REV-267) — на каждый PR, push в `main`, ручной запуск и еженедельно; обе — обязательные проверки защиты `main` (обязательного ревью нет, REV-275). `Images` (сборка Buildx bake с кэшем слоёв GitHub Actions и публикация в GHCR с тегом коммита, REV-274), `Image retention` и `Deploy` идут только из `main` после обеих проверок: `Deploy` по SSH переводит сервер на проверенный коммит (`git merge --ff-only`) и запускает `deploy/deploy.sh`. Секреты (`DEPLOY_HOST`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`) и переменные (`DEPLOY_USER`, `DEPLOY_PATH`, `DEPLOY_PORT`; `DEPLOY_USER` — переменная с REV-274, иначе GitHub маскирует слово `deploy` во всех логах) хранятся в окружении `production` на GitHub; `.env.production` остается на сервере. Схема конвейера, назначение каждого этапа, артефакты, среды и таблица соответствия критерию (43 строки) — README репозитория, раздел «CI/CD» (REV-271); тест `deploy/__tests__/cicd-docs.spec.ts` сверяет его с `ci.yml`.

---

## 3. Архитектура и спецификация модулей

---

### Модуль 0: Поиск локальных бизнесов на картах (Discovery) — REV-26…REV-29

Модуль наполняет воронку лидами без ручного ввода URL: оператор задает нишу и локацию, система ищет бизнесы у картографического провайдера, а оператор выбирает, кого импортировать.

```mermaid
sequenceDiagram
    autonumber
    actor Op as Оператор
    participant UI as DiscoveryDrawer (Дашборд)
    participant API as API /discovery
    participant Q as discovery-queue
    participant W as Discovery Worker
    participant P as OSM / Google Places

    Op->>UI: Провайдер, ниша, локация, ключевое слово, лимит
    opt Кнопка «Определить местоположение» (REV-28)
        UI->>API: GET /discovery/reverse-geocode?lat&lng&lang
        API->>P: Nominatim reverse (уровень города)
        API-->>UI: "City, Country"
    end
    UI->>API: POST /discovery (StartDiscoverySchema)
    API->>Q: Задача discovery
    API-->>UI: 202 { jobId }
    Q->>W: runDiscovery()
    W->>P: Поиск (с запасом: часть листингов отсеется)
    W->>W: Нормализация сайта, дедупликация по домену, сверка с лидами
    W-->>Q: { found, candidates[] }
    loop Поллинг
        UI->>API: GET /discovery/:jobId
        API-->>UI: состояние + кандидаты (new-кандидаты перепроверяются по текущим лидам)
    end
    Op->>UI: Выбор кандидатов в таблице ревью (REV-29)
    UI->>API: POST /discovery/:jobId/import { externalIds }
    API->>API: Данные берутся только из сохраненного результата задачи
    API-->>UI: итог по каждому id (imported / existing_lead / not_importable / not_found / failed)
    Note over API: Импортированные лиды создаются в QUEUED и сразу ставятся в audit-queue
```

#### 0.1. Провайдеры
* **OpenStreetMap (по умолчанию, без ключа):** Nominatim превращает локацию в область Overpass (или радиус вокруг точки), Overpass возвращает объекты с тегами ниши (`OSM_NICHE_FILTERS`, например `real_estate` → `office=estate_agent` и `shop=estate_agent`; в Google Places — запрос `real estate agency`, REV-106) и только с сайтом. Запросы идут с идентифицирующим `User-Agent` (`DISCOVERY_USER_AGENT`), как требуют правила Nominatim/Overpass; конкурентность воркера — `1`.
* **Google Places API (New) Text Search (по ключу `GOOGLE_PLACES_API_KEY`):** официальный API вместо парсинга страниц Google Maps (парсинг нарушает ToS). Лимит Google — 20 результатов на страницу, 60 всего.

#### 0.2. Классификация кандидатов
Воркер ничего не импортирует сам: он возвращает каждый листинг со статусом `DiscoveryCandidateStatus`:

| Статус | Значение |
|---|---|
| `new` | Бизнес с собственным сайтом, которого еще нет среди лидов; только такие можно импортировать |
| `existing_lead` | Домен уже есть среди лидов (с `leadId`) |
| `duplicate` | Тот же домен уже встречался в этой выдаче |
| `no_website` | Нет сайта, либо «сайт» — профиль соцсети или каталога |
| `invalid` | Листинг не прошел валидацию `DiscoveredBusinessSchema` |

Оператору предлагается не больше `limit` новых бизнесов; пропущенные показываются с причиной.

**Повторный поиск без проверенных (REV-107).** `IDiscoveryJobData.excludeDomains` — домены, которые прошлые поиски уже предложили и проверили (до `DISCOVERY_MAX_EXCLUDED_DOMAINS` = 1000). `runDiscovery` после `classify` убирает листинги с этими доменами до сверки с лидами и оценки сайта, не засчитывает их в `limit` (поиск листает дальше) и возвращает их число в `IDiscoveryJobResult.skippedChecked`; перезапрос учитывает их (`maxResults = min((limit + исключено) × 3, 300)`). Дашборд (`searchAgainInput` в `useDiscovery.ts`) строит следующий поиск из параметров задачи: прошлые `excludeDomains` плюс домены предложенных кандидатов, новейшие 1000.

#### 0.2a. Предварительная оценка сайтов (REV-98)
Перед возвратом результата `runDiscovery` вызывает `assessCandidates` (`apps/workers/src/services/site-assessment.service.ts`) для каждого предложенного `new` кандидата: пул из `DISCOVERY_ASSESS_CONCURRENCY` (6) параллельных проверок, каждая с таймаутом `DISCOVERY_ASSESS_TIMEOUT_MS` (8000 мс).

1. `fetchHomePage`: `fetch` с `redirect: 'manual'`, до 5 редиректов, каждый хост проходит `isBlockedHost` (localhost, `.local`/`.internal`, литералы из закрытых диапазонов `isBlockedAddress`), а имя разрешается и отклоняется (`blocked_host`), если хоть один его адрес закрыт; имя без адреса — `unreachable` (REV-260). `fetch` разрешает имя повторно, так что окно для смены DNS здесь остаётся; ущерб ограничен: оценщик читает не больше 2 МБ HTML и не рендерит страницу. Сбой https → повтор по http (ошибка сертификата запоминается). Не 2xx → `http_error`, не HTML → `not_html`, чтение до 2 МБ, кодировка из `Content-Type`.
2. `parseHomePage`: happy-dom `DOMParser` без загрузки и выполнения скриптов; год copyright ищется только в тексте страницы. Перед разбором из HTML убираются `<link rel="preload">` и `modulepreload` (`withoutPreloadLinks`, REV-144): у окна нет базового URL, и относительный preload (Nuxt `/_payload.json`) роняет happy-dom ошибкой `Invalid URL`.
3. `detectBadSigns` / `detectComplexitySigns` (внутренние страницы — общий `collectInternalPages` из REV-38) → `explainVerdict`: вердикт, `verdictReason`, `signScore`, `signScoreNeeded`.
4. Результат проходит `SiteAssessmentSchema` и записывается в `candidate.assessment`; сбой — `{ outcome: 'failed', failure }` без вердикта.

| Вердикт | Простой сайт | Сложный сайт |
|---|---|---|
| `good` | баллы ≥ 2 | никогда |
| `maybe` | баллы = 1 | баллы ≥ 3 |
| `poor` | баллы = 0 | баллы < 3 |

Строгие признаки (нет HTTPS, плохой сертификат, нет `viewport`, таблицы/фреймы, Flash) дают 2 балла, остальные 1. Дашборд (`utils/siteAssessment.ts`, `CandidateAssessment.tsx`) показывает вердикт, признаки и аргумент вердикта, фильтрует и сортирует по вердикту и не предвыбирает слабых кандидатов.

#### 0.3. Импорт и e-mail
* Лид создается через `LeadService.createLead` (статус `QUEUED`, теги `discovered` и `source:<provider>`) и сразу уходит в `audit-queue`.
* Если у листинга нет e-mail, лиду ставится `info@<domain>` и тег `email-guessed`; аудит заменяет его на e-mail, найденный на самом сайте.
* Ошибки конфигурации (нет ключа, локация не найдена, HTTP 400/401/403) завершают задачу как `UnrecoverableError`; таймауты Overpass ретраятся.

> **В работе (REV-35):** устойчивая идентичность лида (нормализованный домен, телефон в E.164, `source` + `externalId` листинга) и бэкфилл существующих лидов, чтобы уже импортированные бизнесы не предлагались повторно. Раздел будет обновлен после слияния.

---

### Модуль 1: Агент аудита (Audit Agent)

Агент аудита запускается в изолированном воркере и осуществляет комплексный сбор данных в четыре параллельных этапа.

```mermaid
flowchart TD
    Start[Старт аудита URL] --> BrowserLaunch[Инициализация Playwright Chromium]
    BrowserLaunch --> Vitals[Замер Core Web Vitals мобильного контекста]
    Vitals --> Consent[Закрытие cookie-баннера: CMP API, текст кнопки, скрытие оверлея]
    Consent --> Capture[Захват Viewport: Mobile 375px & Desktop 1440px + Full-page]
    Capture --> ParallelWork
    
    subgraph ParallelWork [Параллельный аудит]
        Axe[A11y Engine: axe-core WCAG 2.1 AA]
        DOM[Brand DNA: Палитра K-Means, Лого, Шрифты]
        Content[Site Content Extractor: тексты, услуги, отзывы, контакты, JSON-LD]
        SEO[Standards & SEO: OpenGraph, Meta, Viewport, SSL]
    end

    ParallelWork --> VisionAnalysis[Мультимодальный AI UX/UI Аудит]
    VisionAnalysis --> ScoreAggregator[Агрегатор взвешенных оценок 0-100]
    ScoreAggregator --> SaveDB[Сохранение в MongoDB]
    SaveDB --> Chain[Lead.status = AUDITED → задача в ai-gen-queue]
```

#### 1.1. Этапы работы агента:
1. **Эмуляция и снятие снимков (Rendering & Screen Capture):**
   * Запуск Playwright в Headless-режиме с отключением блокировок краулинга (эмуляция актуального User-Agent). Навигация с таймаутом 25 с; один Chromium на процесс воркеров (`browserService`) перезапускается каждые 20 задач, но не закрывается под идущими задачами (REV-163): каждая задача (`captureFullAudit`, `measurePageVitals`, `captureHtmlScreenshot`) держит аренду своего браузера, на пределе он выводится из оборота (новые задачи получают свежий) и закрывается, когда завершится последняя задача на нем. Задача, которая трижды подряд застала только что запущенный браузер отключенным, падает с ошибкой, а не перезапускает его бесконечно.
   * **Закрытие cookie-баннеров (REV-33):** после навигации и до первого скриншота в обоих контекстах `CookieConsentService` принимает согласие через известные CMP (OneTrust, Cookiebot, Didomi, Quantcast, Usercentrics, CookieYes, Complianz, Osano, iubenda, Termly, TrustArc), затем кликает кнопку «Принять» по тексту (en/pl/ru/be/lt/de/fr/uk, включая iframe), затем скрывает оставшиеся оверлеи и снимает блокировку скролла. Бюджет 3 с, шаг никогда не роняет аудит. Мобильные Vitals снимаются до закрытия баннера (не влияет на CLS), axe — после (сканируется разметка самого сайта). Результат сохраняется в `Audit.cookieBannerHandled`.
   * Снятие скриншотов первого экрана (Above-the-fold) для двух брейкпоинтов:
     - Desktop: 1440x900
     - Mobile: 375x812 (iPhone 13/14 viewport)
   * **Полностраничные скриншоты (REV-21):** перед захватом страница прокручивается (подгрузка lazy-контента), анимации появления (AOS/WOW и т. п.) принудительно показываются, высота ограничивается (12 000 / 8 000 CSS px). Снимок всегда обрезается по ширине viewport (REV-313): страница, которая временно шире экрана (например, до запуска каруселей), не превращается в узкую полосу. Ужимается только ширина (1440 / 750 px), поэтому длинные страницы остаются читаемыми. Vision LLM по-прежнему получает только первый экран.
   * Сохранение изображений в S3/MinIO: `screenshots/{leadId}/{desktop,mobile,desktop-full,mobile-full}.webp`.
   * **Контент исходного сайта (REV-23):** `site-content.extractor.ts` выполняется внутри страницы и копирует из DOM (без генерации): title, meta description, H1 и заголовки, абзацы, услуги с описаниями, пункты навигации, реальные отзывы, контентные изображения (включая lazy и CSS-фоны), адрес и часы работы из видимого текста, данные schema.org `LocalBusiness` (JSON-LD: телефон, адрес, часы, рейтинг, год основания) и язык страницы. Приоритет контактов: schema.org > текстовые эвристики > совпадения по классам DOM; для телефона: schema.org > ссылка `tel:` > видимый текст, и отклоненное значение не скрывает следующий источник. Телефон и часы работы принимаются только по правилам `contact-fields.ts` (REV-313): дата, диапазон лет или времени, налоговый номер и IBAN не считаются телефоном, номер с кодом страны фиксированной длины (+370, +371, +375, +380, +48, +7) обрезается по этой длине, счетчик или отдельное число не считается часами работы. При сомнении поле остается пустым. Результат — `Audit.extractedContent` и `Audit.extractedContacts`.

2. **Оценка доступности (Accessibility / a11y):**
   * Инжекция `@axe-core/playwright` в контекст страницы (после закрытия cookie-баннера).
   * Тестирование по стандартам WCAG 2.1 Level AA:
     - Цветовой контраст текста и фонов (Color Contrast Ratio < 4.5:1).
     - Отсутствующие или пустые атрибуты `alt` у изображений.
     - Доступность форм (отсутствие `<label>`, некорректные `for`/`id`).
     - Семантическая иерархия заголовков (`h1`-`h6`).
     - Фокус клавиатуры и ARIA-роли для интерактивных элементов.

3. **Соответствие веб-стандартам и производительность (Lighthouse & Standards):**
   * Запуск мобильного профиля Lighthouse:
     - Core Web Vitals: LCP (Largest Contentful Paint), INP (Interaction to Next Paint), CLS (Cumulative Layout Shift).
     - Наличие корректного Viewport мета-тега, HTTPS сертификата, фавикона, robots.txt, sitemap.xml.
     - Состояние микроразметки (Schema.org / OpenGraph / Twitter Cards).
     - Скорость загрузки и размер тяжелых неоптимизированных ассетов (PNG > 2MB, некэшируемые скрипты).
   * **Реализация (REV-99, REV-102):** Lighthouse не запускается (research.md, ADR 11); метрики хранятся в `Audit.webVitals`. `VitalsService` снимает метрики в мобильном контексте Playwright (375×812, без троттлинга) через `PerformanceObserver` с `buffered: true` (`performance.getEntriesByType` не отдаёт записи LCP и `layout-shift` в Chromium):
     - LCP — `startTime` последней записи `largest-contentful-paint`, в мс. Если записи нет, LCP не подменяется FCP или временем ответа — это ошибка измерения.
     - CLS — наибольшее окно сессии Core Web Vitals (сдвиги с разрывом < 1 с, окно ≤ 5 с) без сдвигов с `hadRecentInput` (Chromium помечает так и сдвиги первых ~500 мс после навигации); считается в `VitalsService.calculateCls`.
     - Стандарты и SEO (REV-102, REV-118) — HTTPS, viewport, title, мета-описание, один `h1`, фавикон (иконка в `<link>` или `/favicon.ico` через `page.request`, 3 с), Schema.org (JSON-LD с `@type` или микроданные) и OpenGraph; читает `readStandardsInDocument` (`standards.page.ts`, самодостаточная функция: в странице через `page.evaluate`, у MVP — в happy-dom); баллы `STANDARDS_POINTS` в `@revamp/shared-types` (20/20/10/10/10/10/10/10), результат — `Audit.standardsChecks`.
     - Нарушения axe-core сохраняются в `Audit.axeViolations` (`AxeService.toStoredViolations`: селектор и HTML до 300 символов, `failureSummary` до 500, до 20 узлов на правило, `nodeCount` — полное число).

4. **Мультимодальный AI-анализ дизайна (Vision UX/UI Critique):**
   * Скриншоты отправляются в Vision LLM со специализированным системным промптом:
     - Оценка визуальной иерархии (Visual Hierarchy & Scannability).
     - Читаемость типографики на мобильных устройствах.
     - Заметность и привлекательность основного CTA (Call to Action).
     - Эффект «устаревшего сайта» (Dated Design Smell: градиенты 2010-х, неадаптивные таблицы, перегруженные меню).
     - Формирование списка из 3 критических UX-проблем и 3 очевидных точек роста (Quick Wins).
   * **Провайдеры Vision (REV-51):** `VISION_LLM_PROVIDER` (`anthropic`, `openai`, `claude-cli`) или, если он пуст, по порядку: ключ Anthropic, ключ OpenAI, локальный Claude Code CLI (если `CLAUDE_CLI_PATH` найден). CLI получает оба скриншота первого экрана (mobile и desktop WebP) как image-блоки одного сообщения через `--input-format stream-json` / `--output-format stream-json` с теми же ограничениями, что и для текста: без инструментов, MCP, настроек и сохранения сессии, во временной рабочей папке. `modelUsed` = `claude-cli:<CLAUDE_CLI_MODEL>`, токены берутся из события `result` CLI (включая кэшированный ввод). Без доступного провайдера аудит завершается ошибкой (REV-45); детерминированная критика применяется только после 3 неудачных реальных вызовов (`aiFallbackUsed: true`, событие `token_usage` не пишется); она не оценивается: критерий дизайна исключается из итоговой оценки, а в `Audit.measurementErrors` пишется `design` с причиной (REV-101).

#### 1.2. Структура скоринга (Composite Score Formula):
$$\text{Total Score} = 0.35 \times S_{\text{Design/UX}} + 0.25 \times S_{\text{Performance}} + 0.20 \times S_{\text{Accessibility}} + 0.20 \times S_{\text{Standards/SEO}}$$

Каждый критерий нормализуется от 0 до 100. **Частичная оценка (REV-100):** если детерминированное измерение не удалось (производительность, доступность или стандарты), его критерий не заполняется ни нулём, ни подставным значением, а исключается из формулы; веса оставшихся критериев масштабируются до суммы 1 (например, без производительности: $\text{Total} = (0.35 S_{D} + 0.20 S_{A} + 0.20 S_{S}) / 0.75$). Причина сохраняется в `Audit.measurementErrors`, дашборд показывает её на шаге «Аудит», а письмо не упоминает неизмеренную метрику. Шаблонная критика дизайна (сбой Vision-модели) тоже считается неизмеренным критерием `design` (REV-101); если не измерен ни один критерий, аудит завершается ошибкой.

**Платформенный аудит (REV-232).** Администратор платформы может измерить сайт бизнеса, которого ещё не добавила ни одна студия (`POST /admin/platform-audits`, §5.6). Это та же детерминированная проверка в той же `audit-queue`, но под именем задачи `platform-audit` и без лида: документ `Audit` создаётся без `leadId`, а лид не создаётся и не двигается; генерация MVP не ставится. Позже Add lead студии на этот сайт берёт `COMPLETED` платформенный аудит: лид создаётся сразу в `AUDITED`, второго аудита нет (§4, п. 6). Исключение (REV-237): у бизнеса невыпущенный лот (`DRAFT` или `OPEN` с `releaseAt` в будущем) — лид получает собственный аудит, чтобы ничто не выдало, что бизнес проверен до выпуска. Воркер пишет только `Audit` и события `token_usage` без студии (`metadata.auditId`, `metadata.businessId`). Аудит в `QUEUED` или `PROCESSING` старше 30 минут считается мёртвым: следующий запрос администратора помечает его `FAILED` и ставит новый.

При оценке ниже 60 система генерирует конкретные продающие тезисы для холодного письма (например: *"Ваш мобильный сайт теряет до 45% клиентов из-за медленного LCP 4.8s и нечитаемого шрифта на смартфонах"*).

---

### Модуль 2: Модуль генерации уникальных MVP с сохранением брендового стиля

Модуль решает сложную инженерную задачу: не просто сгенерировать абстрактный лендинг, а создать **премиальную версию сайта конкретного бизнеса**, сохранив его айдентику (цвета, логотип, тексты, перечень услуг), но упаковав это в современный UX-каркас с конверсионными блоками.

С REV-135 страницу MVP проектирует и пишет модель (один HTML-документ с CSS), а код держит факты: решает, что модель читает, сам подставляет каждый контакт, отклоняет небезопасный ответ, помечает факты, которых нет на исходном сайте, и измеряет результат. Перестройка оригинала, модернизация, группировка секций, Bento-макеты и слой своего дизайна удалены в REV-141.

```mermaid
flowchart TD
    AuditData[Данные аудита: контент, услуги, контакты, бренд, картинки, скриншот] --> Brief[buildMvpSourceBrief: бриф без значений контактов]
    Brief --> Gen[MvpPageGenerator: Vision LLM пишет страницу]
    Gen -->|Провайдер/модель, выбранные оператором| Gen
    Gen --> Check{checkMvpPage}
    Check -->|отклонено, один повтор с причинами| Gen
    Check -->|отклонено дважды / нет провайдера / вызов упал| Fail[MVP_PAGE_FAILURES: ничего не публикуется]
    Check -->|принято| Grounding[checkMvpGrounding: флаги фактов]
    Grounding --> Finish[finishMvpPage: контакты, SEO, цвета и шрифты оператора, форма записи, трекер]
    Finish --> Upload[S3 revamp-demos: index.html + versions/n.html]
    Upload --> Measure[Стандарты, скорость, полнота, баннер До / После]
    Measure --> Review[Lead.status = NEEDS_APPROVAL]
```

#### 2.1. Спецификация пайплайна генерации:
1. **Экстракция бренд-токенов (Brand DNA Extraction):**
   * Парсинг вычисленных стилей (`window.getComputedStyle`) ключевых элементов: кнопок, заголовков, хедера.
   * Алгоритм кластеризации цветов (K-Means по изображениям и стилям) для выделения стабильной палитры:
     - `brandColorPrimary`
     - `brandColorSecondary`
     - `brandAccent`
     - `brandBackground`
   * Извлечение логотипа: поиск `<link rel="icon">`, селекторов `header img`, `nav svg`, `a[href="/"] img`.
   * Извлечение смысловых блоков (NLP/Regex): телефон, WhatsApp, email, физический адрес, график работы, прайс-лист/услуги, блок отзывов.

2. **Бриф (`buildMvpSourceBrief`, `mvp-source-brief.ts`, чистая функция, REV-136):**
   * Единственное место, где решается, что видит модель: `business` (название, ниша, город, URL), `language` (`extractedContent.language`), `services`, `copy` (title, meta description, H1, заголовки, абзацы, пункты услуг, отзывы, рейтинг, год основания — только извлеченное), `brand` (цвета, шрифты, логотип), `images` (картинки оригинала без размеров, без логотипа, без повторов), `placeholders` (по одному на проверенный контакт, `booking` всегда). Лимиты — `MVP_BRIEF_LIMITS` (30 услуг, 40 заголовков, 60 абзацев, 30 пунктов услуг, 10 отзывов, 24 картинки, 12 000 символов текста). Значений контактов в брифе нет; `MvpSourceBriefSchema` проверяет его перед каждым вызовом.
   * **Язык сайта (REV-25, REV-116):** экстрактор читает язык от самого точного источника: `<html lang>`, затем `<meta http-equiv="content-language">`, затем детерминированная догадка по тексту (стоп-слова и буквы, только en/ru/be/pl/lt, без LLM; нет явного победителя — нет языка) и записывает источник в `extractedContent.languageSource` (`SITE_LANGUAGE_SOURCES`: `html` | `meta` | `text`). Модель ставит `<html lang>` брифа (английский — только когда язык неизвестен) и не переводит текст; текст формы записи, которую добавляет код, локализован для en, ru, be, pl, lt (для прочих языков — английский).

3. **Генерация страницы (`MvpPageGenerator`, `mvp-page-generator.ts`, `MVP_PAGE_SYSTEM_PROMPT`, REV-137):**
   * Один Vision-вызов через `LlmClient`: бриф (JSON), разрешенные плейсхолдеры и до 3 тайлов десктопного скриншота аудита. Ответ — один HTML-документ; обрамление кодом снимается. Промпт и проверки — в [`AGENTS.md`](AGENTS.md), Агент 2.
   * Модель свободно выбирает структуру, секции и вид; текст — только из брифа, без новых фактов; контакты и запись — только плейсхолдеры `MVP_PLACEHOLDERS`; все цвета и шрифты — через переменные `MVP_THEME_VARS` в `:root`; картинки — только из брифа; без скриптов, форм, iframe и внешних ресурсов, кроме Google Fonts.
   * `checkMvpPage` (`mvp-page-check.ts`) отклоняет ответ с кодами `MVP_PAGE_CHECKS`; отклоненный ответ повторяется один раз с причинами и самой страницей. Два отклонения или отсутствие провайдера окончательны (`invalid_page`, `not_configured`): `MvpPageUnavailableError` (`UnrecoverableError`), `Lead.generationFailure = { code: 'MVP_PAGE_UNAVAILABLE', reason, message, at }`. Упавшие вызовы (`call_failed`) — обычная ошибка задачи: BullMQ повторяет ее (3 попытки), после последней лид получает только `generationError`. Запасной страницы нет.
   * `checkMvpGrounding` (`mvp-grounding.ts`) извлекает из видимого текста числа и имена и помечает те, которых нет в тексте брифа (`IMvpGroundingFlag`: `kind` `number` | `name`, `text`, `context`). Флаги не отклоняют страницу; они сохраняются в `MvpProject.grounding` и показываются оператору.
   * **Выбор провайдера и модели (REV-30, REV-32):** оператор выбирает провайдера (`anthropic`, `openai`, `gemini`, `claude-cli`) и модель в диалоге генерации; выбор действует только на эту задачу, иначе `pageProvider()`: `VISION_LLM_PROVIDER`, иначе `MVP_LLM_PROVIDER` или первый найденный API-ключ, иначе локальный CLI. Провайдер с ошибкой вызова **никогда** не переключается на другой платный провайдер. `MvpProject` хранит выбранные (`requestedProvider/Model`) и фактические (`provider`, `modelUsed`) значения.
   * **Локальный Claude Code CLI (REV-30):** провайдер `claude-cli` запускает `claude -p` в headless-режиме под аккаунтом, в который залогинен CLI (без API-ключа): без инструментов, без MCP, без пользовательских настроек, во временной рабочей папке; промпт передается через stdin.
   * **Изменения дизайна (REV-162):** при известном языке оператора (задача `operatorLocale`, иначе `Lead.operatorLocale`) user prompt дополняется `changesInstruction`: после `</html>` строка `===CHANGES===` и JSON `{ change, reason }`. `splitChangesBlock` (`mvp-page-changes.ts`) отделяет блок до `checkMvpPage` (по маркеру, иначе по последнему `</html>`), `readDesignChanges` оставляет записи, прошедшие `MvpDesignChangeSchema`. Плохой блок не отклоняет страницу. Самопроверка получает список и может вернуть обновленный, иначе остается список первой страницы.
   * **Визуальная самопроверка (REV-143, за флагом `MVP_PAGE_SELF_REVIEW`, по умолчанию выключена):** принятую страницу (с первого вызова или после повтора) `pageReviewRenderer` (`mvp-page-review.ts`) завершает (`finishMvpPage` без трекера) и снимает целиком в Playwright на 1440 и 390 px (`captureHtmlScreenshot`, `fullPage`). Снимки режутся не больше чем на 2 и 3 тайла, длинная страница — более высокими тайлами, чтобы форма записи и подвал дошли до модели. Один вызов ревизии (`MVP_PAGE_REVIEW_PROMPT`, температура `0.3`) получает бриф, страницу и тайлы; ревизия проходит те же `checkMvpPage`, иначе остается первая страница. Сбой рендера или вызова тоже оставляет первую страницу и никогда не роняет генерацию. Исход (`MvpPageReview`: `revised` | `unchanged` | `rejected` | `failed`) пишется в лог и результат задачи, но не сохраняется. `change` самопроверку не проходит. Замер на 7 сайтах (комментарий в REV-143): прирост по стандартам, axe и горизонтальной прокрутке не измерен, две ревизии убрали подтвержденный текст, поэтому флаг выключен.
   * Задача `ai-gen-queue` передает принятую страницу, тему и флаги в `deploy-queue` (`IDeployJobData.page`); задача без страницы отклоняется (REV-141).

3a. **Завершение страницы (`finishMvpPage`, `mvp-page-finish.ts`, чистая функция, REV-138):** выполняется при каждой публикации из сохраненной сырой страницы:
   * плейсхолдеры заполняются проверенными контактами (`tel:`, `mailto:`, поиск в Google Maps, `#booking`);
   * поисковые теги модели (мета-описание, `og:*`, `twitter:*`, canonical, иконки) заменяются тегами `buildMvpSeo` (REV-118) и иконкой: логотип сайта, иначе монограмма как `data:image/svg+xml` URI (REV-56), поэтому MVP не запрашивает `/favicon.ico` с корня хранилища (MinIO отвечает 403);
   * цвета и шрифты оператора (`MvpProject.controls` поверх `theme`) — завершающий `<style id="rv-controls">:root{…}</style>` и ссылка Google Fonts для выбранной пары;
   * форма записи (`templates/shared/booking.ts`) в конце `<main>` (иначе перед подвалом, иначе в конце `<body>`), ее стили на переменных `--rv-*`, ее скрипт, трекер и скрипт превью (`previewScript`: по `REVAMP_SHOW_TEXT` из дашборда прокручивает к тексту и обводит его, REV-140).

4. **Проверка полноты MVP (REV-36, REV-37):**
   * После рендеринга `MvpCompletenessService` разбирает HTML (`happy-dom`, без нового краулинга) и сверяет его с данными, извлеченными на аудите.
   * Поля и уровни: **critical** — `businessName`, `phone`, `email`, `address`; **important** — `workingHours`, `services`, `socialLinks`; **informational** — `logo`, `images`, `testimonials`, `rating`, `foundingYear`.
   * Статусы: `present`, `missing`, `altered` (есть, но другое), `not_in_source` (на исходном сайте нет), `unsourced` (контакт в MVP, которого нет на исходном сайте — вероятно, выдуман).
   * Если LLM настроен (`MVP_COMPLETENESS_LLM=true`), поля судит LLM: каждый вердикт должен дословно цитировать MVP. Код принимает вердикт, только если цитата есть в тексте, ссылках или URL изображений MVP, телефон/e-mail совпадают с источником после нормализации и имеют `tel:`/`mailto:`-ссылку, а «missing» не перекрывает найденное кодом совпадение. `not_in_source` и итоговый балл (веса 3/2/1 по уровням) всегда считает код.
   * При отсутствии провайдера, таймауте (`MVP_COMPLETENESS_LLM_TIMEOUT_MS`), ошибке или невалидном ответе после одного повтора используется сравнение только кодом; причина сохраняется в `llmError`. Сбой самого сравнения дает отчет `unverified` и никогда не роняет задачу.
   * Отчет валидируется Zod, сохраняется в `MvpProject.completenessReport` и пересчитывается при каждой генерации, а при каждой повторной публикации (изменение, цвета и шрифты, восстановление версии) — кодом без LLM, чтобы описывать опубликованную страницу. Отчет носит рекомендательный характер: он ничего не одобряет, не блокирует и не отправляет.

5. **Компиляция, изоляция и деплой:**
   * Сборка страницы в один оптимизированный бандл (HTML + inline CSS/JS).
   * Инжекция аналитического скрипта трекинга (`revamp-tracker.js`): регистрирует факт входа владельца, скролл, клики по кнопкам демо.
   * MVP раздается с хоста хранилища (MinIO / `PREVIEW_DOMAIN`), поэтому скрипт подключается по абсолютному адресу API (REV-52): `<script src="{PUBLIC_API_URL}/track/revamp-tracker.js" data-api="{origin PUBLIC_API_URL}" data-token="…">`, и события уходят на `{PUBLIC_API_URL}/track/mvp-event`. Относительный путь `/api/v1/...` разрешился бы в хранилище (403). Без `PUBLIC_API_URL` скрипт не встраивается. Адрес фиксируется при генерации: после его смены MVP нужно перегенерировать.
   * Публикация в бакет `revamp-demos` по ключу `v/{previewSlug}/index.html` (slug — транслитерированное название бизнеса + 6 последних символов `leadId`). Прототипы владельцев (REV-256) лежат в том же бакете по ключу `owner-previews/{requestId}/{nonce}/index.html`.
   * **Версии (REV-138):** каждая генерация, изменение и восстановление сохраняет сырую страницу (плейсхолдеры не заполнены) как `v/{previewSlug}/versions/{n}.html` и запись `MvpProject.versions` (`n`, `kind` `generate` | `change` | `restore`, `instruction?`, `from?`, `jobId?`, `provider?`, `model?`, `storagePath`, `changes?`, `createdAt`). `changes` (REV-162) — список изменений дизайна от модели: генерация пишет его через задачу `deploy-queue` (`page.changes`), `change` — обновленный список, `restore` — копию списка восстановленной версии; текущий список — у последней версии. Хранится не больше `MVP_MAX_VERSIONS` (20): самая старая удаляется из хранилища и записи. `index.html` перезаписывается, адрес превью не меняется. Стандарты, скорость, полнота, флаги, `editedAt` и новая версия пишутся одним обновлением.
   * Автоматический снимок созданного лендинга через Playwright для формирования баннера «До/После» (Split-screen Comparison, 1200x630). На баннере только измеренные значения (REV-126): LCP, нарушения axe и балл стандартов оригинала (`comparableStandardsScore`), балл стандартов MVP (`checkMvpStandards` до выгрузки, тот же, что пишется в `MvpProject.standards`); неизмеренное опускается, без скриншота оригинала — надпись «not available».

6. **Перегенерация (REV-31):**
   * Правила `mvpGenerationMode` (`@revamp/validation`): из `AUDITED` — первая генерация; из `NEEDS_APPROVAL` — только с `forceRegenerate`; после постановки письма в отправку (`SCHEDULED` и далее) и во время генерации — запрещено (409).
   * Существующий проект сохраняет `previewSlug`: объекты в бакете перезаписываются (`Cache-Control: no-cache`), уже отправленная ссылка остается рабочей. `MvpProject` один на лид; обновляются `generatedAt` и `generationCount`, а превью в дашборде сбрасывает кэш по `Lead.mvpGeneratedAt`.
   * Лид остается в `GENERATING`, пока деплой не опубликует новое превью. После исчерпания ретраев (или сразу при окончательной ошибке `UnrecoverableError`) лид возвращается в `AUDITED` (первая генерация) или `NEEDS_APPROVAL` (предыдущий MVP цел), а причина пишется в `Lead.generationError`; если страницу не дала модель — еще и код `MVP_PAGE_UNAVAILABLE` с причиной (`MVP_PAGE_FAILURES`) в `Lead.generationFailure`.
   * Дашборд (REV-53): `MvpPreviewFrame` закрывает превью оверлеем от клика «Перегенерировать» до загрузки новой версии в iframe. Мутация генерации имеет ключ `['generate-mvp']` и остается в ожидании, пока список лидов не покажет `GENERATING` (`useIsMvpGenerationPending`), поэтому разрыва между кликом и оверлеем нет. Если URL превью не изменился (сбой), оверлей снимается сразу, а если новая версия не загрузилась, то через 20 с. `sandbox` iframe не меняется.


7. **Изменения опубликованной страницы (REV-139, `mvp-page-queue`):** только в `NEEDS_APPROVAL` и только у страницы модели (есть `page`/`theme`; MVP прежнего генератора — `409 MVP_PREVIOUS_GENERATOR`, только перегенерация).
   * `change` (`POST /mvp/:id/edit`): генератор в режиме `change` получает текущую сырую страницу и слова оператора и возвращает всю страницу; те же проверки и повтор. Неудача ничего не публикует (`502 MVP_EDIT_FAILED` с причиной).
   * `controls` (`PATCH /mvp/:id/tokens`): цвета (пять ролей, текст на фоне и на поверхности не ниже `MVP_MIN_CONTRAST` 4,5:1) и пара шрифтов из `MVP_FONT_CHOICES` сохраняются в `controls` и публикуются без вызова модели и без новой версии.
   * `restore` (`POST /mvp/:id/versions/:n/restore`): сырая страница версии `n` проверяется по текущему аудиту и публикуется с текущими `controls` как новая версия `restore`.
   * API ждет задачу до 420 с (изменение) или 120 с (цвета, шрифты, восстановление) и передает воркеру срок (`deadline`); воркер начинает публикацию, только если до срока осталось больше `PUBLISH_MARGIN_MS` (90 с), иначе задача ничего не публикует, и API, который еще ждет, отвечает `502 MVP_EDIT_FAILED` (для `change` генератор сам останавливается на этом сроке с `call_failed`). `504 MVP_EDIT_TIMEOUT` — только если задача не завершилась за время ожидания (стояла в очереди или публикация затянулась); если она уже выполнялась или ее состояние неизвестно, `message` говорит, что изменение еще может быть опубликовано. У каждого обращения к Redis свой предел (REV-317): постановка в очередь — 5 с, иначе `503 QUEUE_UNAVAILABLE`; ожидание результата заканчивается не позже чем через 15 с после своего срока, даже если Redis пропал во время ожидания.
---

### Модуль 3: Модуль персонализированных писем (Email Outreach)

Модуль отвечает за упаковку результатов аудита и созданного MVP в персональное письмо, исключающее ощущение шаблонного спама.

```mermaid
sequenceDiagram
    autonumber
    actor Lead as Владелец бизнеса
    participant MailWorker as Email Worker
    participant Dashboard as React Дашборд (HITL)
    participant PreviewEngine as Сервер демо-MVP
    participant Tracking as Tracking & Webhook API

    MailWorker->>Dashboard: Создание черновика письма (Draft)
    Note over Dashboard: Оператор проверяет аудит, MVP и текст письма
    Dashboard->>MailWorker: Ручной аппрув [Approve & Send]
    MailWorker->>Lead: Доставка персонализированного письма (HTML + PlainText)
    Lead->>MailWorker: Открытие письма (Срабатывает Tracking Pixel)
    MailWorker->>Dashboard: Статус: Email Opened
    Lead->>Tracking: Клик по ссылке в письме: GET /api/v1/track/click/{token} (лид → CLICKED)
    Tracking-->>Lead: 302 на MVP-демо с ?token=…
    Lead->>PreviewEngine: Открытие MVP-демо
    PreviewEngine->>Tracking: POST /api/v1/track/mvp-event (pageview, dwell_time, cta_click)
    Tracking->>Dashboard: Push-нотификация: "Лид изучает интерактивное демо (45 сек)!"
```

#### 3.1. Генератор структуры письма:
* **Тема (Subject Line):** Динамическая, персонализированная (например: *«Заметили 3 ошибки в мобильной версии {{businessName}} (и подготовили быстрый прототип)»*).
* **Тело письма:**
  1. *Персонализированное вступление:* упоминание конкретного города, специфики бизнеса.
  2. *Конкретные факты:* «Мы протестировали ваш сайт на смартфонах: оценка доступности {{a11yScore}}/100, время загрузки {{lcpTime}} сек».
  3. *Наглядная демонстрация:* Встроенный адаптивный GIF / скриншот «Старый сайт vs Новый адаптивный MVP».
  4. *Ценность без давления:* «Мы не берем денег за аудит — мы уже собрали для вас интерактивную концепцию с сохранением вашего фирменного стиля и логотипа: [Открыть прототип {{businessName}}]».
  5. *Call To Action:* Простая ссылка без сложных регистраций + предложение созвониться на 10 минут, если концепт понравился.

#### 3.2. Deliverability & Safeguards (Инфраструктура доставки):
* **Ротация доменов и почтовых ящиков:** Поддержка нескольких прогретых вторичных доменов (например, `getrevamp.co`, `revamp-audit.com`).
* **Ограничение скорости (Throttling):** Не более 15–20 писем в час с одного ящика для исключения попадания в спам-фильтры Google/Яндекс/Outlook.
* **Автоматическая валидация MX/DNS:** Предварительная проверка существования почтового ящика лида (ZeroBounce/Hunter API или встроенный SMTP handshake).
* **Соблюдение законов (CAN-SPAM / GDPR / 152-ФЗ):** Обязательный одноэтапный `Unsubscribe-Link` и физический адрес отправителя в футере.

---

### Модуль 4: Дашборд управления на React & Material UI (HITL & Analytics)

Дашборд служит единым рабочим местом оператора/менеджера по продажам.

```
+-----------------------------------------------------------------------------------------+
| [Logo] Revamp Admin       | Поиск по домену/лиду...        | [Квоты: 84/100] [Оператор v] |
+-----------------------------------------------------------------------------------------+
| [Панель]     | [Pipeline] Kanban: Воронка лидов                             [+ Новый аудит] |
| > Лиды       +--------------+--------------+--------------+--------------+--------------+
| > Аудиты     | В очереди (4)| Анализ (2)   | Ожидает (8)  | Отправлено(12| Кликнули (5) |
| > Шаблоны    | site1.ru     | site5.ru     | [!] auto.ru  | dental.ru    | VIP-law.ru   |
| > Почта      | bakery.com   | fitness.com  | law-help.ru  | clinic-spb.ru| [Демо: 3 мин]|
| > Аналитика  +--------------+--------------+--------------+--------------+--------------+
| > Настройки  |                                                                           |
|              | ДЕТАЛЬНЫЙ РЕВЬЮ-МОДАЛ (HITL APPROVAL GATE):                               |
|              | +-------------------------------+---------------------------------------+ |
|              | | ИСХОДНЫЙ САЙТ (Оценка: 38/100)| НОВЫЙ СГЕНЕРИРОВАННЫЙ MVP             | |
|              | | [Скриншот десктоп / мобайл]   | [Интерактивный фрейм: 100% отзывчивый]| |
|              | | - LCP: 5.4s (Критично)        | - Чистая палитра (Взята с логотипа)   | |
|              | | - A11y: 41/100 (Нет контраста)| - Добавлен виджет быстрой записи      | |
|              | +-------------------------------+---------------------------------------+ |
|              | | ЧЕРНОВИК ПИСЬМА ДЛЯ ОТПРАВКИ:                                         | |
|              | | Кому: director@auto.ru   | Тема: 3 проблемы в мобильной версии...     | |
|              | | [ WYSIWYG Редактор письма с подстановкой переменных ]                | |
|              | | [Перегенерировать MVP]   [Редактировать код]  [ ОДОБРИТЬ И ОТПРАВИТЬ ]| |
|              | +-----------------------------------------------------------------------+ |
+--------------+---------------------------------------------------------------------------+
```

#### 4.1. Архитектура фронтенд-приложения:
* **Компонентная система:** `@mui/material`, `@mui/icons-material`, `@mui/x-data-grid` для работы с большими таблицами лидов.
* **Темизация (REV-49):** дизайн-система в духе Hyperliquid, целиком в теме MUI (`apps/dashboard/src/theme/theme.ts`). Основной режим — тёмный: глубокий сине-зелёный почти черный фон (`#0B1418` / `#0F1A1F`) и один мятный акцент (`#97FCE4`); светлый режим использует те же оттенки, затемнённые для белого фона. Токены (`TOKENS`): фон, поверхности (`surface.sunken` / `surface.raised`), границы (`border.subtle` / `border.strong`), текст, семантические цвета с `soft`-подложкой, цвета этапов воронки (`palette.stage.*`: колонки Kanban). Формы плоские и плотные: скругления 4–10 px (`RADIUS`), рамки 1px вместо теней, компактные поля ввода, табличные цифры (`tabular-nums`, вариант типографики `metric` для KPI). Цветные чипы статусов — тонированная подложка + цвет текста того же тона. Все пары текст/фон проходят WCAG AA (≥ 4.5:1), это проверяется тестом `theme.spec.ts`. В компонентах нет захардкоженных цветов: только токены темы (исключения — пресеты цвета бренда MVP и превью письма, которое намеренно показывает светлый почтовый клиент на токенах светлой темы).
* **Управление состоянием и кэшем:**
  - `TanStack Query (React Query v5)`: инвалидация кэша списков лидов, polling для отображения прогресса аудита, генерации и поиска бизнесов.
  - `Zustand`: глобальное состояние активных фильтров; открытый лид задается маршрутом `/leads/:id` (REV-76), а черновик письма хранит само ревью лида (`useEmailDraft`, REV-77); `useDiscoveryStore` (открыт ли поиск и активная задача — переживает закрытие модалки), `useLlmChoiceStore` (последний выбранный провайдер/модель), `useLanguageStore` (язык интерфейса), `useSidebarStore` (свернуто ли боковое меню, REV-46; хранится в `localStorage`).
* **Локализация (REV-24):** `i18next` + `react-i18next` с типизированными ключами. Английский словарь — источник, словари ru/be/pl/lt проверяются по нему на этапе компиляции. Язык: сохраненный выбор → язык браузера → английский; хранится в `localStorage`, `<html lang>` следует за ним. Даты форматируются по языку (для be — `ru-BY`, где у браузера нет белорусских данных). Тексты MUI core и DataGrid локализованы для en/ru/be/pl (для lt MUI локали не поставляет).
* **Боковое меню (REV-39, REV-46):** только пункты с существующими экранами, активный пункт берется из текущего экрана. Сворачивается в полосу иконок (72px) с подсказками-названиями; выбор сохраняется между перезагрузками.

#### 4.2. Ключевые экраны:
0. **Очередь ревью (`/`, `ReviewQueuePage`, REV-79):** вкладки групп «Ждут вас», «В работе», «Аутрич», «Закрыты» со счетчиками (`LEAD_STATUS_BUCKET`), список группы 380px и ревью выбранного лида (`LeadReview`) рядом. Группа и лид — в query-параметрах `bucket` и `lead`; после одобрения или отклонения выбирается следующий лид, а выбранный лид, который воркер перевел в другую группу, остается в списке до перехода оператора к другому лиду (`keepSelectedLead`, REV-86). Быстрые фильтры списка по статусу и диапазону оценки (REV-80) — локальное состояние страницы, привязанное к группе, в URL не попадают. Порядок, выбор, фильтры и правила клавиш `J` / `K` / `Enter` — чистые функции в `utils/reviewQueue.ts` (`keepSelectedLead`, `filterQueue`, `queueStatusOptions`, `scoreBandOptions`, `scoreBand`), слушатель клавиш — `useQueueHotkeys`. Кнопка «Открыть на весь экран» в заголовке ревью (слот `headerActions` у `LeadReview`, REV-89) открывает выбранный лид на `/leads/:id` через тот же `useOpenLead`, что и `Enter`.
1. **Pipeline Kanban & DataGrid:**
   * Переключение между табличным представлением (MUI DataGrid с фильтрацией по скорингу, нише, городу) и Kanban-доской статусов.
2. **Ревью лида в три шага (`LeadReview`, `/leads/:id`, REV-77):** на экране один шаг, внизу панель действий (`ReviewActionBar`) с одним основным действием на шаг (Далее, Далее, Одобрить и отправить) и «Отклонить лид» на каждом шаге. Одобрение есть только на шаге «Письмо» и включается через 500 мс после его открытия; все шаги смонтированы, поэтому правки письма (`useEmailDraft`) и iframe переживают переходы.
   * Шаг 1 «Аудит» (`AuditStep`): скриншот исходного сайта (Desktop / Mobile), метрики LCP, a11y, мобильность; под каждым значением строка о том, как оно измерено и какие значения хорошие (LCP на телефоне 375px, хорошо до 2,5 с; число нарушенных правил WCAG 2.1 A/AA по axe-core, а не элементов; оценка мобильной версии от Vision-модели по скриншотам), REV-103. Колонка находок (380px) стоит рядом со скриншотом только с брейкпоинта `xl` (1536px, `AUDIT_ROW_BREAKPOINT`); уже — находки идут под скриншотом во всю ширину, чтобы рядом со списком очереди (380px) они не сжимались (REV-83).
   * Шаг 2 «Прототип» (`PrototypeStep`): интерактивный `<iframe sandbox="allow-scripts allow-same-origin">` со сгенерированным MVP, тулбар брейкпоинтов (Desktop / Tablet / Mobile), флаги фактов страницы со ссылкой «Показать в превью», «Что изменилось» (измеренное, под ним — «Изменения дизайна» последней версии от модели, REV-162) и плавающая панель «Инструменты дизайна»: изменение своими словами, цвета, шрифты, версии с восстановлением и перегенерация (REV-140).
   * Полностраничные скриншоты исходного сайта в прокручиваемом просмотрщике со ссылкой «Открыть в полном размере» (REV-21).
   * Чек-лист полноты MVP (`CompletenessChecklist`, REV-36/37): поле, значение на исходном сайте, значение в MVP, статус, кто решил (LLM или код), метод и модель проверки.
   * Кто написал страницу MVP: провайдер и модель (`MvpSourceChip`, REV-32, REV-137).
3. **Шаг 3 «Письмо» (подтверждение отправки, HITL):**
   * Быстрый предпросмотр темы и текста письма.
   * Кнопка инлайн-редактирования текста перед отправкой.
   * Кнопка «Перегенерировать MVP» с подтверждением и выбором провайдера/модели (REV-31, REV-32).
   * Если критическое поле MVP отсутствует, изменено или выдумано, одобрение требует дополнительного подтверждения (REV-36).
   * Большая акцентная кнопка «Подтвердить и отправить» (`Ctrl/Cmd + Enter`).
4. **Карточки Kanban:** кнопки «Сгенерировать MVP» (для `AUDITED`) и «Перегенерировать MVP» (для `NEEDS_APPROVAL`), чип «Пробелы в данных» при критических проблемах полноты, текст последней ошибки генерации (`generationError`). Для `AUDIT_FAILED`: чип «Аудит не удался» с причиной, кнопки «Повторить аудит» и «Отклонить» (REV-44).
5. **Поиск бизнесов (`DiscoveryDrawer` + `DiscoveryReview`, REV-27…REV-29, REV-78):** кнопка «Найти компании» в хедере и значок «Найти компании» на панели навигации открывают правую панель шириной 600px с шагами **Где → Проверка → Импорт**. Шаг не хранится отдельно, а выводится из стора (`discoveryStep`): нет активной задачи — «Где» (провайдер, город/район с автоопределением, ниша, ключевое слово, лимит); есть задача — «Проверка» (очередь/поиск с прогрессом, ошибка, результат до REV-29 или список кандидатов); есть итог импорта (`useDiscoveryStore.importResult`) — «Импорт» (сводка: импортировано / не импортировано / ошибки, «Проверить оставшиеся», «Новый поиск», «Готово»). Поэтому закрытие панели во время поиска и повторное открытие возвращают на тот же шаг. «Изменить поиск» и «Назад» возвращают на «Где» с параметрами прошлого поиска. Пока поиск идет, панель можно свернуть кнопкой «Выполнять в фоне»; тогда кнопка в хедере (`DiscoveryButton`, REV-40) сама опрашивает задачу через общий `discoveryStatusQueryOptions` и показывает спиннер, бейдж с числом новых бизнесов или ошибку, пока оператор не откроет результат (`useDiscoveryStore.resultsSeen`). Панель поиска и `DiscoveryFinishWatcher` смонтированы в `Layout`, поэтому задача отслеживается на любой странице; при завершении задачи в фоне `DiscoveryFinishWatcher` показывает уведомление (новые бизнесы / ничего нового / ошибка), клик по которому открывает панель (REV-41, один раз на задачу через `notifiedJobId`).
6. **Аналитический дашборд:**
   * Конверсионная воронка (Аудиты -> Отправлено -> Открыто -> Переходов на MVP -> Ответы).
   * График активности лидов (время нахождения на демо-сайте, клики по кнопке «Оставить заявку»).
7. **Рынок лотов и админ-страница (REV-238):** два маршрута. `/market` (`MarketPage`, все роли, клавиша `4`): замаскированные карточки лотов (`GET /lots`, поля `IMaskedLot` и ничего больше), фильтры в адресе, полоса ближайших слотов выпуска (`GET /lots/releases`, местное время, UTC в подсказке), панель интересов (`/interests`, запись только `owner` и `operator`) с чипом совпадения, состояния «пусто», «лимит» (`RATE_LIMITED`, одна повторная попытка) и «недоступно» (`LISTINGS_UNAVAILABLE`). `/admin` (`AdminPage`, только `platformAdmin` из `GET /auth/me`; остальные уходят на очередь): вкладки «Demand» (`GET /admin/demand`, запуск `POST /admin/scans`), «Scans» (`GET /admin/scans`, обновление, пока сканирование активно) и «Lots» (`GET /admin/lots`, `open` в ближайший слот, `withdraw` с подтверждением).
   * **Покупка со стороны интерфейса:** «Buy» → `POST /lots/:id/reserve` (шаг `reserving`); Stripe.js загружается только теперь (`@stripe/stripe-js/pure`) с публичным ключом из ответа; Payment Element оплачивает карту (`confirmPayment`, `redirect: 'if_required'`, шаг `paying` → `confirming`); затем `GET /reservations/:id` каждые 2 с до 3 минут (`PAID` → шаг `checking`, потом `SUCCEEDED` → «Purchase complete» и «Open lead», или `REFUNDING` / `REFUNDED` → объяснение по `refundReason` и `invalidReason`); истечение по часам браузера до `expiresAt`, отмена или закрытие на этапе оплаты → `POST /reservations/:id/cancel`. Сервер остаётся авторитетом: интерфейс ничего не выдаёт и не возвращает сам. Последовательность вебхука, проверки сайта и возврата — диаграмма в §5.9; подробности экранов — `frontend-expertise.md`.

---

## 4. Схема базы данных (MongoDB / Mongoose)

> Схемы ниже отражают фактические модели и типы `@revamp/shared-types`. Модели Mongoose определены один раз в пакете `@revamp/db` (`packages/db/src/models`); `apps/api/src/models` и `apps/workers/src/models` только реэкспортируют их (REV-48), поэтому API и воркеры всегда работают с одной схемой. Коллекции `organizations`, `users` и `memberships` (REV-206) хранят студии, пользователей и их роли; данные лидов от организации пока не отбираются (REV-209), роли `owner`, `operator` и `viewer` и приглашения (`invitations`) добавлены в REV-207. Локально MongoDB работает как одноузловой replica set `rs0` с контролем доступа, поэтому доступны транзакции; приложение подключается пользователем `revamp_app` с ролью `readWrite` (REV-198, §7 п. 5). Связь «один к одному» лида с `MvpProject` и с `EmailCampaign` обеспечивает сама база: `leadId` в обеих коллекциях — уникальный индекс (`UK`, REV-201). Запись идет upsert-ом с фильтром `{ leadId }`; одновременную вставку MongoDB повторяет как обновление, а развертывание MVP повторяет upsert один раз после E11000 (одновременно уникален `previewSlug`). Базу, созданную до REV-201 (обычный индекс `leadId_1`, возможны дубликаты), переводит `npm run migrate:unique-lead-children --workspace=@revamp/api`: пробный прогон по умолчанию, `-- --apply` при остановленных воркерах; оставляет MVP, на который указывает `Lead.previewUrl` (иначе новейший), и кампанию с самым продвинутым статусом (`UNSUBSCRIBED` первым, иначе новейшую). API и воркеры при старте предупреждают, пока миграция не выполнена.

```mermaid
erDiagram
    Lead ||--o{ Audit : has
    Business ||--o{ Lead : "pursued by studios"
    Business ||--o{ Audit : "measured by"
    Business ||--o{ ContactRight : "held through"
    Organization ||--o{ ContactRight : holds
    Lead ||--o{ ContactRight : "claimed for"
    Organization ||--o{ Lead : owns
    Lead ||--o| MvpProject : "has (one per lead)"
    Audit ||--o| MvpProject : generates
    Lead ||--o| EmailCampaign : targets
    Lead ||--o{ AnalyticsEvent : tracks
    EmailCampaign ||--o{ AnalyticsEvent : tracks

    Lead {
        ObjectId _id PK
        ObjectId tenantId FK
        ObjectId businessId FK
        string businessName
        string originalUrl
        string domain
        string niche
        string city
        string contactEmail
        string contactPhone
        string ownerName
        string status
        number totalScore
        string[] tags
        string previewUrl
        string comparisonBannerUrl
        Date mvpGeneratedAt
        string generationError
        Mixed generationFailure
        string auditError
    }

    Business {
        ObjectId _id PK
        string domain UK
        string originalUrl
        string businessName
        string niche
        string city
        object contactHold
        date optedOutAt
    }

    ContactRight {
        ObjectId _id PK
        ObjectId tenantId FK
        ObjectId businessId FK
        ObjectId leadId FK
        string source
        date grantedAt
        date expiresAt
        date cooldownUntil
        date endedAt
    }

    SuppressedAddress {
        ObjectId _id PK
        string hash UK
    }

    Audit {
        ObjectId _id PK
        ObjectId leadId FK
        ObjectId businessId FK
        string status
        object scores
        object webVitals
        object standardsChecks
        object a11ySummary
        array axeViolations
        array measurementErrors
        object designCritique
        object extractedBrandTokens
        object extractedContacts
        object extractedContent
        object screenshotUrls
        object cookieBannerHandled
        object siteEra
        boolean aiFallbackUsed
        Date completedAt
    }

    MvpProject {
        ObjectId _id PK
        ObjectId leadId FK, UK
        ObjectId auditId FK
        string previewSlug
        string fullPreviewUrl
        string storageHtmlPath
        string comparisonBannerUrl
        string page
        object theme
        object controls
        array grounding
        array versions
        object standards
        object performance
        object completenessReport
        string provider
        string modelUsed
        string requestedProvider
        string requestedModel
        Date generatedAt
        number generationCount
        Date editedAt
        boolean isPublished
    }

    EmailCampaign {
        ObjectId _id PK
        ObjectId leadId FK, UK
        ObjectId mvpProjectId FK
        string status
        string subject
        string bodyHtml
        string trackingToken
        string approvedBy
        Date approvedAt
        Date scheduledAt
        Date sentAt
        Date unsubscribedAt
        object metrics
    }

    AnalyticsEvent {
        ObjectId _id PK
        ObjectId leadId FK
        ObjectId campaignId FK
        string trackingToken
        string eventType
        number dwellTimeSeconds
        number scrollDepthPercent
        object metadata
        Date timestamp
    }

    Organization ||--o{ Membership : has
    User ||--o{ Membership : joins
    Organization ||--o{ Invitation : issues

    Organization {
        ObjectId _id PK
        string name
        object sender
    }

    User {
        ObjectId _id PK
        string email UK
        string passwordHash
        string name
    }

    Membership {
        ObjectId _id PK
        ObjectId userId FK
        ObjectId organizationId FK
        string role
    }

    Invitation {
        ObjectId _id PK
        ObjectId organizationId FK
        string email
        string role
        string tokenHash UK
        ObjectId invitedBy FK
        Date expiresAt
        Date acceptedAt
        Date revokedAt
    }
```

> Диаграмма выше показывает поля коллекций конвейера лида, студий и реестра контактов. Полная диаграмма связей всех 21 коллекции, включая лоты, интересы, сканирования, покупку, журнал платежей, возвраты, заявки владельцев и журнал миграций, с кратностями, — `database-expertise.md` §5 (REV-180); поля этих коллекций — словарь данных там же, §4, индексы и их планы `explain` — §6.

Результаты поиска бизнесов (Discovery) в MongoDB не хранятся: список кандидатов живет в результате BullMQ-задачи `discovery-queue` в Redis (вместе с оценкой сайта `assessment`, REV-98), и импорт читает его оттуда.

### Детальное описание коллекций:

#### 1. `leads`
```typescript
interface ILead {
  _id: Types.ObjectId;
  tenantId?: Types.ObjectId;     // студия (организация), REV-208; у лидов до студий нет, пока не прошёл migrate:tenants (REV-209)
  businessId?: Types.ObjectId;   // общий Business сайта (REV-208); частичный уникальный индекс { tenantId, businessId }
  businessName: string;
  originalUrl: string;
  domain: string;                 // hostname без www, в нижнем регистре
  niche: 'dental' | 'auto' | 'legal' | 'beauty' | 'construction' | 'medical' | 'restaurant' | 'fitness' | 'real_estate' | 'other';
  city?: string;                  // улица сюда не пишется: полный адрес хранится в Audit.extractedContacts
  contactEmail?: string;          // необязателен (REV-45): аудит берет e-mail с сайта; для Discovery может быть info@<domain> с тегом email-guessed
  contactPhone?: string;
  ownerName?: string;
  operatorLocale?: 'en' | 'ru' | 'be' | 'pl' | 'lt';   // REV-162: язык дашборда при добавлении; на нем модель пишет изменения дизайна первой генерации
  status: LeadStatus;             // см. жизненный цикл ниже
  totalScore?: number;
  tags: string[];                 // discovered, source:osm|google, email-guessed
  previewUrl?: string;
  comparisonBannerUrl?: string;
  mvpGeneratedAt?: Date;          // сброс кэша превью после перегенерации (REV-31)
  generationError?: string;       // причина последнего сбоя генерации (REV-31)
  generationFailure?: IMvpRenderFailure;   // REV-137: { code: 'MVP_PAGE_UNAVAILABLE', reason: 'not_configured' | 'call_failed' | 'invalid_page', message?, at }, когда страницу не дала модель
  auditError?: string;            // причина окончательного сбоя аудита, одна строка (REV-44)
  createdAt: Date;
  updatedAt: Date;
}
```

**Жизненный цикл лида (фактические переходы):**

```mermaid
stateDiagram-v2
    [*] --> QUEUED: POST /leads, импорт из Discovery
    QUEUED --> AUDITING: audit worker
    AUDITING --> AUDITED: аудит завершен
    AUDITING --> AUDIT_FAILED: последняя попытка, постоянная ошибка (DNS, сертификат) или задача зависла после падений воркера (stalled, REV-145)
    QUEUED --> AUDIT_FAILED: задача аудита не поставилась в очередь (Redis недоступен, REV-202)
    AUDIT_FAILED --> QUEUED: «Повторить аудит» (POST /audits/trigger)
    AUDITED --> GENERATING: авто-цепочка или «Сгенерировать MVP»
    GENERATING --> NEEDS_APPROVAL: deploy worker опубликовал превью / сбой перегенерации (старый MVP цел)
    GENERATING --> AUDITED: сбой первой генерации
    NEEDS_APPROVAL --> GENERATING: «Перегенерировать MVP» (forceRegenerate)
    NEEDS_APPROVAL --> SCHEDULED: HITL-аппрув оператором
    SCHEDULED --> SENT: email worker
    SCHEDULED --> NEEDS_APPROVAL: задача отправки не поставилась в очередь после одобрения (Redis недоступен, REV-203)
    SCHEDULED --> REJECTED: MX-проверка домена не прошла (email worker)
    SENT --> OPENED: пиксель
    SENT --> CLICKED: клик-редирект
    SENT --> ENGAGED: dwell time / CTA в демо
    OPENED --> CLICKED: клик-редирект
    OPENED --> ENGAGED: dwell time / CTA в демо
    CLICKED --> ENGAGED: dwell time / CTA в демо
    note right of REJECTED
        Оператор отклоняет лид из QUEUED, AUDITING,
        AUDIT_FAILED, AUDITED, GENERATING, NEEDS_APPROVAL
    end note
    note right of ENGAGED
        UNSUBSCRIBED: из любого статуса
        (POST /track/unsubscribe/:token), финальный
    end note
```

Диаграмма повторяет таблицу `LEAD_TRANSITIONS` из `@revamp/validation` (REV-62): `canTransition(from, to)` и `leadStatusesInto(to)` используют все места, где меняется статус лида (маршруты API, трекинг, воркеры аудита, генерации, деплоя и отправки), обычно как атомарный фильтр `findOneAndUpdate({ _id, status: { $in: leadStatusesInto(to) } })`. Повтор задачи BullMQ может заново выставить тот же статус (`includeSelf`), но устаревшая задача или поздний трекинг никогда не переводят лид назад: аудит пропускает лид, который уже не в `QUEUED`; воркер генерации пропускает лид, который не может перейти в `GENERATING`; deploy worker переводит в `NEEDS_APPROVAL` только лид в `GENERATING`; `SENT` и отказ по MX не перезаписывают отписку, пришедшую во время отправки.

`UNSUBSCRIBED` выставляет только `POST /track/unsubscribe/:token` (REV-73); одобрение и email worker такому лиду отказывают. Единственный выход из него — ребро `UNSUBSCRIBED → AUDITED` (REV-257): им пользуется только выдача права по входящему лоту, когда владелец сам согласился на контакт и студия купила лот (`INBOUND_GRANT_REOPENABLE`); `inbound-edge-guard.spec.ts` не даёт другому коду запрашивать статусы, из которых можно перейти в `AUDITED`. С REV-227 одна отписка через `recordBusinessOptOut` (`@revamp/db`, одна транзакция) переводит в `UNSUBSCRIBED` лиды этого бизнеса во всех студиях (список статусов — `leadStatusesInto('UNSUBSCRIBED')`, передаёт API). Статусы `PENDING`, `MVP_READY`, `AWAITING_APPROVAL`, `APPROVED`, `DISPATCHED`, `REPLIED` удалены из `LeadStatus` (REV-62); `npm run migrate:lead-statuses --workspace=@revamp/api` переводит сохраненные лиды: `PENDING` → `QUEUED`, `MVP_READY`/`AWAITING_APPROVAL`/`APPROVED` → `NEEDS_APPROVAL`, `DISPATCHED` → `SENT`, `REPLIED` → `ENGAGED`. Дашборд относит каждый статус к колонке Kanban в `apps/dashboard/src/utils/leadStages.ts`.

#### 2. `audits`
```typescript
interface IAudit {
  _id: Types.ObjectId;
  businessId?: Types.ObjectId;    // общий Business, который измерил аудит (REV-208); COMPLETED-аудит читают лиды всех студий этого бизнеса
  leadId: Types.ObjectId;         // повторный аудит создает новый документ; воркер пишет в самый свежий
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  // 0-100; неизмеренный критерий отсутствует, total взвешен по измеренным (REV-100); design нет при шаблонной критике (REV-101)
  scores: { total: number; design?: number; accessibility?: number; performance?: number; standards?: number };
  // Только измеренные в странице LCP (мс) и CLS; Speed Index и INP не хранятся — headless-загрузка их не измеряет (REV-105)
  webVitals: { lcp?: number; cls?: number };     // до REV-102 — lighthouseMetrics (migrate:audit-vitals)
  // Проверки стандартов (REV-102); отсутствуют, если страницу не удалось прочитать
  standardsChecks?: { https: boolean; viewport: boolean; title: boolean; metaDescription?: boolean; singleH1?: boolean; favicon: boolean; structuredData: boolean; openGraph: boolean };   // metaDescription, singleH1 — REV-118, у аудитов до него нет
  // Измерения, которые не удалось снять, и причина; их значения в документе отсутствуют (REV-100)
  measurementErrors?: Array<{ measurement: 'performance' | 'accessibility' | 'standards' | 'design'; message: string }>; // AUDIT_MEASUREMENTS; 'sections' (REV-113) удален в REV-141 — у старых аудитов дашборд его не показывает
  a11ySummary?: {                  // отсутствует, если сканирование axe не удалось
    violationsCount: number;
    contrastIssuesCount: number;
    missingAltCount: number;
    criticalViolations: Array<{ id: string; description: string; impact?: string; selector: string }>;
  };
  // Все нарушения axe-core с усечением (REV-102); отсутствуют, если сканирование не удалось
  axeViolations?: Array<{
    id: string; impact?: string; description: string; help: string; helpUrl: string; tags: string[];
    nodeCount: number; nodes: Array<{ target: string; html: string; failureSummary?: string }>;
  }>;
  designCritique: {
    visualHierarchyRating: number;
    mobileFriendlinessRating: number;
    primaryCtaFound: boolean;
    datedDesignFactors: string[];
    criticalFlaws: Array<{ title: string; impact: string; recommendation: string }>;
    quickWins: string[];
  };
  extractedBrandTokens: {
    primaryColor: string;
    secondaryColor: string;
    accentColor: string;
    fontFamilies: string[];
    logoUrl?: string;
    faviconUrl?: string;
  };
  extractedServices?: string[];
  siteEra?: Mixed;                // REV-114: насколько устарел вид главной страницы (SiteEraSchema): { dated, score, signs: SiteDatedSign[], contentWidth? }; dated — score >= SITE_DATED_THRESHOLD (3); из HTML и DOM, без LLM
  siteEraError?: string;          // REV-114: почему признаки не удалось прочитать; аудит при этом не падает, вердикта нет
  extractedContacts?: {           // REV-23: детерминированно с исходного сайта
    phone?: string; email?: string; address?: string; workingHours?: string;
    socialLinks: Array<{ platform: string; url: string }>;
  };
  extractedContent?: {            // REV-23: тексты и структура исходного сайта, дословно из DOM
    language?: string; title?: string; metaDescription?: string; ogImage?: string; h1?: string;
    languageSource?: 'html' | 'meta' | 'text';  // REV-116: откуда взят language
    headings: string[]; paragraphs: string[];
    serviceItems: Array<{ title: string; description?: string }>;
    navItems: string[];
    testimonials: Array<{ text: string; author?: string }>;
    images: string[];
    rating?: { value: number; count?: number };
    foundingYear?: number;
  };
  screenshotUrls: {
    desktopOriginal: string;
    mobileOriginal: string;
    desktopFull?: string;         // REV-21
    mobileFull?: string;          // REV-21
    comparisonBanner?: string;
  };
  cookieBannerHandled?: { desktop?: string; mobile?: string }; // REV-33: dismissed:cmp:<platform> | dismissed:text | ... | not_found | timeout | error
  aiFallbackUsed?: boolean;
  errorMessage?: string;
  createdAt: Date;
  completedAt?: Date;
}
```

#### 3. `mvp_projects`
```typescript
interface IMvpProject {
  _id: Types.ObjectId;
  tenantId?: Types.ObjectId;      // студия лида (REV-209); по ней API отбирает данные студии
  auditId: Types.ObjectId;
  leadId: Types.ObjectId;         // уникальный индекс (REV-201): один проект на лид; перегенерация обновляет его на месте
  previewSlug: string;            // e.g. "dental-art-a1b2c3"; не меняется при перегенерации
  fullPreviewUrl: string;         // <S3_ENDPOINT>/revamp-demos/v/<slug>/index.html
  storageHtmlPath: string;        // v/<slug>/index.html
  comparisonBannerUrl?: string;   // banners/<slug>.webp, 1200x630
  isPublished: boolean;
  generatedAt?: Date;             // REV-31
  generationCount?: number;       // REV-31
  editedAt?: Date;                // REV-85, REV-139: последняя опубликованная перемена (изменение, цвета и шрифты, восстановление)
  page?: string;                  // REV-138: сырая страница модели (плейсхолдеры не заполнены); нет у MVP прежнего генератора
  theme?: {                       // REV-138 (MvpThemeSchema): значения MVP_THEME_VARS из :root страницы
    primary: string; accent: string; bg: string; surface: string; text: string; fontHeading: string; fontBody: string;
  };
  controls?: Partial<IMvpTheme>;  // REV-139: цвета и шрифты оператора поверх theme; сбрасываются перегенерацией
  grounding?: Array<{             // REV-138: факты страницы, которых нет на исходном сайте; не отклоняют страницу
    kind: 'number' | 'name'; text: string; context: string;   // context — до 80 символов вокруг
  }>;
  versions?: Array<{              // REV-138: опубликованные версии, от старой к новой, не больше MVP_MAX_VERSIONS (20)
    n: number;                    // 1, 2, …; не переиспользуется
    kind: 'generate' | 'change' | 'restore';
    instruction?: string;         // слова оператора для change
    from?: number;                // версия, которую восстановил restore
    jobId?: string;               // задача, опубликовавшая версию (повтор задачи переиспользует ее)
    provider?: string; model?: string;
    storagePath: string;          // v/<slug>/versions/<n>.html
    changes?: Array<{ change: string; reason: string }>;   // REV-162: изменения дизайна от модели на языке оператора (MvpDesignChangeSchema, до 8); restore копирует
    createdAt: Date;
  }>;
  performance?: {                 // REV-119 (MvpPerformanceSchema): опубликованная страница в мобильном профиле аудита, LCP и CLS тем же кодом в странице (VitalsService.readVitalsInPage); при каждой публикации
    webVitals?: { lcp?: number; cls?: number };  // lcp в мс; без LCP — error, подставного числа нет; REV-303: при сбое загрузки поля нет (только error, host, measuredAt)
    score?: number;               // calculatePerformanceScore, как у оригинала; только при LCP
    host: string;                 // где измерено: хост превью, а не хостинг бизнеса
    measuredAt: Date;
    error?: string;               // 'The page reported no largest-contentful-paint entry' или причина сбоя загрузки
  };
  standards?: {                   // REV-118 (MvpStandardsSchema): проверки опубликованной страницы теми же правилами, что и аудит; пересчитываются при каждой публикации
    checks: { https: boolean; viewport: boolean; title: boolean; metaDescription: boolean; singleH1: boolean; favicon: boolean; structuredData: boolean; openGraph: boolean };   // https — готовность к HTTPS: ничего не грузится по http://
    score: number;                // сумма баллов STANDARDS_POINTS пройденных проверок
  };
  completenessReport?: {          // REV-36/37
    status: 'verified' | 'unverified';
    score?: number;               // 0-100, веса critical 3 / important 2 / informational 1
    hasCriticalIssues: boolean;
    checks: Array<{
      field: CompletenessField; tier: 'critical' | 'important' | 'informational';
      status: 'present' | 'missing' | 'altered' | 'not_in_source' | 'unsourced';
      originalValue?: string; mvpValue?: string; note?: string; judgedBy?: 'llm' | 'code';
    }>;
    method?: 'llm' | 'deterministic';
    model?: string;
    llmError?: string;
    error?: string;
    checkedAt: Date;
  };
  provider?: 'anthropic' | 'openai' | 'gemini' | 'claude-cli' | 'deterministic'; // REV-32, REV-137: кто написал страницу; 'deterministic' — только у MVP прежнего генератора
  modelUsed?: string;
  requestedProvider?: 'anthropic' | 'openai' | 'gemini' | 'claude-cli';
  requestedModel?: string;
  createdAt: Date;
  updatedAt: Date;
}
```

#### 4. `email_campaigns` & `analytics_events`
```typescript
interface IEmailCampaign {
  _id: Types.ObjectId;
  tenantId?: Types.ObjectId;      // студия лида (REV-209)
  leadId: Types.ObjectId;         // уникальный индекс (REV-201): одна кампания на лид; одобрение перезаписывает ее
  auditId: Types.ObjectId;
  mvpProjectId: Types.ObjectId;
  status: 'DRAFT' | 'NEEDS_APPROVAL' | 'APPROVED' | 'SCHEDULED' | 'SENDING' | 'DELIVERED' | 'BOUNCED' | 'REJECTED' | 'UNSUBSCRIBED';
  senderEmail: string;     // адрес отправителя студии на момент отправки (REV-221)
  senderName?: string;     // имя отправителя студии (REV-221)
  deliveryMode?: 'SIMULATED';   // доставка имитируется (REV-221)
  outbox?: { from: string; to: string; subject: string; headers: Map<string, string>; html: string; text: string };  // итоговое письмо
  recipientEmail: string;
  subject: string;
  previewText?: string;
  bodyHtml: string;        // draftToHtml(body, preheader): экранированный HTML одобренного черновика (REV-72)
  bodyPlainText?: string;  // одобренный черновик как есть, без {{переменных}} (REV-72)
  trackingToken: string;
  requiresManualReview: boolean;
  approvedBy?: string;
  approvedAt?: Date;
  scheduledAt?: Date;
  sentAt?: Date;
  bouncedAt?: Date;
  bounceReason?: string;
  unsubscribedAt?: Date;   // первый POST /track/unsubscribe/:token (REV-73)
  metrics: {
    openedAt?: Date;
    openCount: number;
    clickedAt?: Date;
    clickCount: number;
    demoVisitCount: number;
    totalDwellTimeSeconds: number;
  };
}

interface IAnalyticsEvent {
  leadId?: Types.ObjectId;
  campaignId?: Types.ObjectId;
  mvpProjectId?: Types.ObjectId;
  trackingToken?: string;
  eventType: 'open' | 'click' | 'pageview' | 'dwell_time' | 'cta_click' | 'booking_intent' | 'scroll_depth' | 'token_usage' | 'unsubscribe';
  dwellTimeSeconds?: number;
  scrollDepthPercent?: number;
  ipHash?: string;
  userAgent?: string;
  metadata?: Record<string, unknown>;
  timestamp: Date;
}
```

#### 5. Демо-данные и экспорт базы (REV-199)

* `npm run db:seed` загружает фиксированный демо-набор (`buildDemoDataset`, `packages/db/src/seed/demo-dataset.ts`): 10 лидов с тегом `demo-seed` в статусах `QUEUED`, `AUDIT_FAILED`, `AUDITED` (×2), `NEEDS_APPROVAL`, `SENT`, `OPENED`, `CLICKED`, `ENGAGED`, `UNSUBSCRIBED`, их аудиты, 6 MVP (`MvpProject` с `theme`, `standards` и версией 1), 6 кампаний и события трекинга. Пограничные случаи: лид без email, аудит с проваленным замером производительности и шаблонной дизайн-критикой (`measurementErrors`), проваленный аудит с причиной. Два демо-лида в `AUDITED` остаются в этом статусе: автоматическое восстановление воркеров их пропускает (REV-204).
* Все домены и адреса — в зарезервированной зоне `.test` (RFC 2606): она не резолвится, поэтому MX-проверка воркера email отклоняет любую отправку.
* Запись идёт через модели `@revamp/db` (`insertMany` с валидацией схем) в одной транзакции, с фиксированными `_id` (префикс `5eed`). Обычный запуск добавляет недостающие демо-документы и сохраняет изменённые оператором; `--reset` восстанавливает их и удаляет всё, что демо-лиды получили после засева (повторный аудит, новый MVP или кампанию, события). Документы других лидов не читаются, не меняются и не удаляются.
* HTML-страницы MVP загружаются в `S3_BUCKET_DEMOS` (`v/demo-<лид>/index.html` и `versions/1.html`) до записи в базу.
* Скрипт отказывается работать при `NODE_ENV=production`, с `mongodb+srv` и с любым хостом, кроме `localhost`, `127.0.0.1`, `::1` и `mongo` (`assertLocalSeedTarget`).
* Экспорт: `npm run db:dump` (`mongodump --archive --gzip` внутри контейнера `revamp-mongo`, файл `backups/<db>-<время>.archive.gz`) и `npm run db:restore -- <файл> [--drop]` (`mongorestore`). Без `MONGO_CONTAINER` используется `revamp-mongo`, а URI с портом, отличным от 27017, отклоняется. Пароль передаётся через окружение и конфиг-файл внутри контейнера, не через аргументы командной строки.


#### Слой доступа к данным студии (REV-209)
Лиды, MVP, кампании и события принадлежат студии (`tenantId`). API читает и пишет их только через `scopeFor(tenantId)` (`apps/api/src/data/tenant-scope.ts`; `req.tenant` ставит `requireAuth`): каждый фильтр превращается в `{ $and: [{ tenantId }, фильтр] }`, создание и upsert проставляют студию, фильтр, обновление или документ, называющие `tenantId`, отклоняются, конвейеры агрегации со стадиями `$lookup`/`$unionWith`/`$merge`/`$out`/`$graphLookup` запрещены. Запись другой студии отвечает тем же 404, что и несуществующая (`LEAD_NOT_FOUND`, `MVP_NOT_FOUND`, `AUDIT_NOT_FOUND`, `NO_COMPLETED_AUDIT`, `DISCOVERY_JOB_NOT_FOUND`). Аудиты и бизнесы общие: аудит отдаётся только через лид студии. Публичные маршруты (`/track/*`, `GET /mvp/preview/:slug`) берут студию из секрета: кампания по `trackingToken` или MVP по slug, дальше всё в её студии; `leadId` из тела запроса не принимается. Поиск Discovery несёт `tenantId` в данных задачи; чужой или безымянный отвечает `DISCOVERY_JOB_NOT_FOUND`. **Воркеры (REV-210).** Каждая задача очереди (аудит, генерация, deploy, отправка, тестовая отправка, mvp-page) несёт `tenantId` студии; API берёт его из `req.tenant`, воркеры передают дальше по цепочке аудит → генерация → deploy. Воркер до первой записи сверяет его с `tenantId` лида (`assertJobTenant`, `apps/workers/src/tenant.ts`): задача без `tenantId`, с чужим или у лида без студии падает с `UnrecoverableError` и ничего не пишет, а запросы воркера к `Lead`, `MvpProject` и `EmailCampaign` добавляют `tenantId`. Обработчики сбоев (`audit-failure`, `generation-failure`) меняют только лид студии задачи и не закрывают общий аудит чужого лида. Восстановление при старте ставит в очередь только лидов со студией. Задачи, поставленные до выкладки, и лиды до `migrate:tenants` падают с понятной причиной.

Тест `tenant-guard.spec.ts` падает на прямом запросе к четырём моделям вне `data/`, `tenant-isolation.spec.ts` на настоящем MongoDB проверяет каждый маршрут из чужой студии.

#### 6. `businesses` (REV-208)
```typescript
interface IBusiness {
  _id: Types.ObjectId;
  domain: string;       // канонический (`normalizeDomain`), нижний регистр, уникален: один бизнес на сайт для всех студий
  originalUrl: string;
  businessName: string;
  niche: NicheType;
  city?: string;
  contactHold?: { rightId: Types.ObjectId; tenantId: Types.ObjectId; expiresAt: Date; cooldownUntil: Date };  // REV-224
  optedOutAt?: Date;    // отказ бизнеса от писем: блокирует все студии (REV-224, REV-227)
}
```
* Бизнес пишется upsert-ом с фильтром `{ domain }` (повтор один раз после E11000, как в REV-201); лид хранит копии полей идентичности, аудит — `leadId` лида, который его запустил (у платформенного аудита, REV-232, `leadId` нет), и `businessId`.
* Чтение аудита лида (`findAuditForLead`): свой самый новый аудит, иначе самый новый `COMPLETED` аудит бизнеса. Проверка id аудита из запроса — `auditBelongsToLead`.
* Индексы: уникальный `businesses.domain`; частичный уникальный `leads.{ tenantId, businessId }` и `leads.businessId`; составной `audits.{ businessId, status, createdAt: -1 }`. Аудит после `COMPLETED` только для чтения: воркеры публикации ничего не пишут в него (баннер сравнения хранится на лиде и в MVP). `POST /mvp/generate` несёт `leadId`; id аудита без `leadId` отклоняется, если аудит читает больше одного лида; `GET /mvp/:id` не ищет по id аудита.

#### 6a. Реестр контактов: `contactrights`, `suppressedaddresses` (REV-224, эпик E2)
```typescript
interface IContactRight {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;     // студия-держатель
  businessId: Types.ObjectId;   // общий бизнес
  leadId: Types.ObjectId;       // лид студии, для которого выдано право
  source: 'ADD_LEAD' | 'PURCHASE' | 'MIGRATION' | 'INBOUND';   // INBOUND — лот по согласию владельца (REV-257)
  grantedAt: Date;
  expiresAt: Date;              // grantedAt + CONTACT_RIGHT_DAYS (14)
  cooldownUntil: Date;          // expiresAt + CONTACT_COOLDOWN_DAYS (30)
  endedAt?: Date; endReason?: 'opted_out';
}
interface ISuppressedAddress { _id: Types.ObjectId; hash: string; }   // SHA-256 адреса после trim().toLowerCase(), уникален
```
* Право выдаётся только `grantContactRight` (`@revamp/db`): в сессии вызывающего (или своей транзакции) сравнение-и-замена `Business.contactHold` с фильтром «удержания нет или `cooldownUntil <= now`, бизнес не отказался», затем запись `ContactRight` с тем же id. Одновременные выдачи на один бизнес дают ровно одного победителя (20 параллельных на настоящем `mongod`); отказ — результат `opted_out` / `held` (с `expiresAt`) / `cooldown` (с `availableAt`), без записи и без имени чужой студии. Охлаждение блокирует все студии, включая бывшего держателя. Сроки передаёт вызывающий (`CONTACT_RIGHT_DAYS`, `CONTACT_COOLDOWN_DAYS` в env API); пакет env не читает.
* Действующее право: `findActiveContactRight` (`grantedAt <= now < expiresAt`, без `endedAt`). `endContactRight` завершает право досрочно и сдвигает начало охлаждения (для отказа, REV-227).
* Существующие лиды: `npm run migrate:contact-rights --workspace=@revamp/api` (пробный прогон, `-- --apply`): самый старый открытый лид студии на бизнес получает право с момента миграции (закрытые `REJECTED`, `AUDIT_FAILED` — никогда), лиды других студий перечисляются как конфликты без изменений; бизнес с лидом `UNSUBSCRIBED` получает `optedOutAt` и хэш адреса. API и воркеры предупреждают при старте, пока миграция не прошла (`checkContactRights`).
* Выдача при добавлении лида и импорте (REV-225): `addLeadToBusiness` с `contactRight` берёт право в транзакции добавления; отказ откатывает лид, аудит и новый бизнес. Кандидаты поиска несут `unavailable` (`contactAvailabilityByDomain`), импорт сообщает `right_held` / `cooldown` / `opted_out`. Проверка при одобрении и отправке, отказ на все студии и дашборд — REV-226 … REV-228.

#### 6b. `lots` — лоты платформы (REV-232, эпик E3)
```typescript
interface ILot {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;     // ref Business
  auditId: Types.ObjectId;        // ref Audit: COMPLETED-аудит (лида студии или платформенный), по которому назначена цена
  niche: NicheType; city: string; // копии бизнеса; лот без города не создаётся
  priceCents: number; currency: string;
  band: 'A' | 'B' | 'C' | 'D';    // lotBandFromNeed(need)
  need: number;                   // 0..1
  priceSignals: { signal: string; value: number; need: number; weight: number }[];
  status: 'DRAFT' | 'OPEN' | 'RESERVED' | 'SOLD' | 'WITHDRAWN';
  releaseAt?: Date; withdrawnAt?: Date;
  withdrawReason?: 'admin' | 'claimed_by_studio' | 'opted_out';
  live?: boolean;                 // true у DRAFT, OPEN, RESERVED; снимается у SOLD и WITHDRAWN
}
```
* Лот принадлежит платформе: у него нет `tenantId`, студии видят лоты только через будущую витрину (REV-233). Цена и полоса считаются кодом (`priceFromAudit`, spec §3.7), не моделью.
* Индексы: частичный уникальный `{ businessId }` при `live: true` (не больше одного живого лота на бизнес), `{ status, niche, city, band }`, `{ auditId }`.
* Переходы задаёт `LOT_TRANSITIONS` (`@revamp/validation`): `DRAFT` → `OPEN` / `WITHDRAWN`; `OPEN` → `RESERVED` / `WITHDRAWN`; `RESERVED` → `OPEN` / `SOLD` / `WITHDRAWN`; `SOLD` и `WITHDRAWN` конечные. Каждая запись статуса — атомарный фильтр `status: { $in: lotStatusesInto(to) }` (`transitionLot`, `@revamp/db`).
* `createLot` проверяет допустимость записью в бизнес в той же транзакции, что и вставка: бизнес не отказался, нет действующего права и охлаждения, город задан. Одновременная выдача права (`grantContactRight`) тоже пишет бизнес, поэтому лот не появляется на бизнесе, который студия только что взяла.
* Add lead и импорт студии на бизнес с лотом `DRAFT` или `OPEN` выигрывают: право выдаётся, лот становится `WITHDRAWN` (`claimed_by_studio`) в той же транзакции, ответ о лоте не говорит (`withdrawLots`). Лот `RESERVED` не трогается (REV-234). Отказ бизнеса от писем (`recordBusinessOptOut`) снимает все живые лоты (`DRAFT`, `OPEN`, `RESERVED`) с причиной `opted_out`; снятый `RESERVED` лот должен вернуть деньги покупателю (REV-234).

#### 6c. `interests` — интересы студий (REV-236, эпик E3)
```typescript
interface IInterestDocument {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;   // студия-владелец
  niche: NicheType;
  city: string;               // как ввела студия, 1–100 знаков
  cityKey: string;            // normalizeCityKey(city)
  createdBy: Types.ObjectId;  // ref User
}
```
* Интерес личный для студии, не даёт ни права, ни приоритета, ни зарезервированного лота и ничего не определяет (статический тест изоляции). Доступ из API только через `req.tenant` (`scopeFor().interests`); единственное чтение поверх студий — `listInterestDemand` в `apps/api/src/data/`, оно возвращает счёт студий и ничего больше.
* `cityKey` — `normalizeCityKey` (`@revamp/validation`): NFC, без символов `\p{Cf}`, `trim`, пробелы сжаты, `toLocaleLowerCase('en')`. Полного приведения регистра нет (`İstanbul`, `Straße` сохраняют форму); город только из невидимых символов отклоняется.
* Индексы: уникальный `{ tenantId, niche, cityKey }` и `{ niche, cityKey }`. На студию не больше `MAX_INTERESTS_PER_STUDIO` (50); при гонке предел мягкий.

#### 6d. `lotreservations`, `ledgerentries` — покупка лота (REV-234, эпик E3)
```typescript
interface ILotReservationDocument {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId; lotId: Types.ObjectId; businessId: Types.ObjectId; auditId: Types.ObjectId; userId: Types.ObjectId;
  amountCents: number; currency: string;
  status: 'PENDING' | 'PAID' | 'SUCCEEDED' | 'EXPIRED' | 'CANCELED' | 'REFUNDING' | 'REFUNDED';
  paymentIntentId?: string;     // Stripe, уникален; клиентский секрет не хранится
  expiresAt: Date;
  leadId?: Types.ObjectId; rightId?: Types.ObjectId;   // после оплаты
  refundReason?: 'expired' | 'canceled' | 'lot_unavailable' | 'right_refused' | 'opted_out' | 'invalid_business' | 'verification_failed';
  paidAt?: Date;                // REV-235: когда пришла оплата
  invalidReason?: 'unreachable' | 'closed' | 'redesigned' | 'blocked';   // REV-235
  mvpQueued?: boolean;
}
interface ILedgerEntryDocument {   // только добавление
  tenantId: Types.ObjectId; reservationId: Types.ObjectId; lotId: Types.ObjectId;
  type: 'PAYMENT_CREATED' | 'PAYMENT_SUCCEEDED' | 'PAYMENT_FAILED' | 'PAYMENT_CANCELED' | 'REFUND_CREATED' | 'REFUND_SUCCEEDED' | 'REFUND_FAILED' | 'BUSINESS_INVALID'
    | 'PARTIAL_REFUND_CREATED' | 'PARTIAL_REFUND_SUCCEEDED' | 'PARTIAL_REFUND_FAILED'   // REV-258: по одному разу на удержание
    | 'REFUND_RETRY_CREATED';   // REV-241: повтор полного возврата, по одному на попытку
  attempt?: number;   // REV-241: номер повтора 1–3 у REFUND_RETRY_CREATED и у REFUND_FAILED отказанного повтора (индекс refund_attempt_once)
  amountCents: number; currency: string;
  paymentIntentId?: string; refundId?: string; stripeEventId?: string; reason?: string;
}
interface IRightRefundDocument {   // REV-258: коллекция rightrefunds, принадлежит студии-покупателю
  tenantId: Types.ObjectId; rightId: Types.ObjectId;   // rightId уникален: один возврат на право
  reservationId: Types.ObjectId; lotId: Types.ObjectId; businessId: Types.ObjectId;
  paymentIntentId?: string;
  amountCents: number; priceCents: number; currency: string;   // floor(priceCents × неиспользованное / срок), не меньше 1
  clock: { grantedAt: Date; expiresAt: Date; endedAt: Date };
  cause: 'opt_out' | 'owner_withdrawal';
  status: 'PENDING' | 'CREATED' | 'SUCCEEDED' | 'FAILED';
  refundId?: string; refundCreatedAt?: Date; settledAt?: Date;
  failure?: { code: string; message: string; at: Date };
}
```
* `RightRefund` (REV-258): `PENDING` пишется внутри транзакции отказа (`optOutInSession` → `writePendingRightRefund`), дальше только `right-refunds.ts`. Переходы — `RIGHT_REFUND_TRANSITIONS`: `PENDING` → `CREATED` / `FAILED`; `CREATED` → `SUCCEEDED` / `FAILED`; `SUCCEEDED` → `FAILED` (возврат вернул банк); `FAILED` конечный. Каждый переход (`markRightRefundCreated` / `Succeeded` / `Failed`) — одна транзакция: атомарный фильтр `status: { $in: rightRefundStatusesInto(to) }` и запись журнала `PARTIAL_REFUND_*`. Индексы: уникальные `{ rightId }` и разреженный `{ refundId }`, `{ status, updatedAt }` для подмётов; в журнале частичный уникальный `partial_refund_once` `{ type, reservationId }`. `LotReservation` при частичном возврате не меняется (`SUCCEEDED`).
* `Lot.reservation { id, tenantId, expiresAt }` ставится вместе со статусом `RESERVED` и снимается при любом другом переходе; из `RESERVED` лот выходит только с фильтром по `reservation.id`.
* Переходы удержания — `RESERVATION_TRANSITIONS` (`@revamp/validation`): `PENDING` → `PAID` / `EXPIRED` / `CANCELED` / `REFUNDING`; `PAID` → `SUCCEEDED` / `REFUNDING` (REV-235); `EXPIRED` и `CANCELED` → `REFUNDING`; `REFUNDING` → `REFUNDED`. `PAID` не истекает: удержание само держит лот `RESERVED`, пока идёт проверка. Добавлены поля `paidAt`, `invalidReason` (`unreachable`, `closed`, `redesigned`, `blocked`), причины возврата `invalid_business`, `verification_failed`, причина снятия лота `invalid_business` и запись журнала `BUSINESS_INVALID`. Каждая запись — сравнение-и-замена по `status`.
* Транзакции в `packages/db/src/lot-purchase.ts`: `reserveLot` (пишет документ студии, чтобы её собственные резервирования шли по очереди; считает действующие права `PURCHASE` и ожидающие удержания против `MAX_PURCHASED_RIGHTS_PER_STUDIO`; проверяет бизнес записью, как `createLot`), `expireLotReservation`, `cancelLotReservation`, `completeLotPurchase`, `markRefunded`.
* `completeLotPurchase` выдаёт право ровно один раз: удержание `PENDING` → `SUCCEEDED`, лот `RESERVED` → `SOLD`, лид студии (создаётся `AUDITED` с тегом `purchased` из аудита лота или берётся существующий), `grantContactRight` с `source: 'PURCHASE'` и запись `PAYMENT_SUCCEEDED` — одной транзакцией. Любая оплата, которую нельзя выдать правом (удержание истекло или отменено, лот снят, не совпали сумма или валюта, бизнес отказался, право отказано), получает возврат с причиной (`refundReason`).
* Журнал: хуки Mongoose запрещают обновление и удаление, писатель один — `appendLedgerEntry`; статический тест проверяет вызовы. Индексы: уникальные `lotreservations.{ lotId }` среди `PENDING`, `lotreservations.paymentIntentId`, `ledgerentries.stripeEventId`, частичный `ledgerentries.{ reservationId, type }` для однократных типов.
* Add lead студии на бизнес с лотом `RESERVED` отвечает `409 CONTACT_RIGHT_HELD` до конца удержания, как при любом удержании (REV-232 оставлял `RESERVED` нетронутым). Отказ бизнеса от писем снимает и `RESERVED` лот; ожидающее удержание остаётся, а пришедшая оплата возвращается (`opted_out`).

#### 6e. `platformscans` — сканирования платформы (REV-237, эпик E3)
```typescript
interface IPlatformScanDocument {
  _id: Types.ObjectId;
  niche: NicheType;
  city: string;                 // для показа
  cityKey: string;              // normalizeCityKey(city)
  trigger: 'demand' | 'admin';
  requestedBy?: Types.ObjectId; // администратор (trigger: admin)
  demandStudios?: number;       // сколько разных студий хотели область (trigger: demand)
  status: 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';
  counts: { found: number; eligible: number; audited: number; skipped: number; lots: number };
  error?: string;
  startedAt?: Date; finishedAt?: Date;
}
```
* Сканирование принадлежит платформе: `tenantId` нет, студия его не видит. Переходы — `SCAN_TRANSITIONS` (`@revamp/validation`): `QUEUED` → `RUNNING` / `FAILED`; `RUNNING` → `DONE` / `FAILED`. Записи — сравнение-и-замена по статусу, счётчики добавляются через `$inc`.
* Индексы: частичный уникальный `{ niche, cityKey }` при `status` `QUEUED` / `RUNNING` (одно активное на область), `{ niche, cityKey, createdAt: -1 }` (окно повтора), `{ status, createdAt: -1 }`.
* `requestScan` (`@revamp/db`): `SCAN_ALREADY_ACTIVE` (индекс), `SCAN_TOO_RECENT` (сканирование области, не провалившееся, моложе `SCAN_REPEAT_DAYS`; сканирование по спросу также ждёт `SCAN_FAILED_BACKOFF_HOURS` после неудачи по своим причинам); администратор обходит только окна. Активное сканирование, не обновлявшееся `SCAN_STALE_MINUTES`, помечается `FAILED` при следующем запросе области.
* Лот из сканирования открывается в слот выпуска (`nextReleaseTimes`, `LOT_RELEASE_HOURS_UTC`, `LOT_RELEASE_MIN_LEAD_MINUTES`); k-группы листинга разбиваются по городу в нижнем регистре.

#### 7. `organizations`, `users`, `memberships` (REV-206)
```typescript
interface IOrganization { _id: Types.ObjectId; name: string;              // ≤ 100 знаков
  sender?: { name: string; address: string };  // отправитель аутрича студии (REV-221), задает владелец
}

interface IUser {
  _id: Types.ObjectId;
  email: string;                // нижний регистр, уникален на всю платформу
  passwordHash: string;         // 'scrypt$<соль hex>$<ключ hex>'; пароль не хранится и не логируется
  name?: string;
}

interface IMembership {
  _id: Types.ObjectId;
  userId: Types.ObjectId;       // ref User
  organizationId: Types.ObjectId; // ref Organization
  role: 'owner' | 'operator' | 'viewer'; // ORGANIZATION_ROLES (REV-207)
}

interface IInvitation {                      // REV-207
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  email: string;                // нижний регистр; присоединиться можно только с этим адресом
  role: 'owner' | 'operator' | 'viewer';
  tokenHash: string;            // SHA-256 одноразового токена, уникален; сам токен не хранится
  invitedBy: Types.ObjectId;    // ref User
  expiresAt: Date;              // 7 дней
  acceptedAt?: Date | null;     // единожды, при использовании
  revokedAt?: Date | null;      // владелец отозвал или заменено новым приглашением
}
```
* Регистрация (`createOrganizationWithOwner`, `@revamp/db`) пишет организацию, пользователя и членство владельца одной транзакцией. Индексы: уникальный `users.email`; уникальный `{ userId, organizationId }` и `{ organizationId }` у `memberships`; уникальный `invitations.tokenHash` и `{ organizationId, createdAt: -1 }`. Приглашение и членство пишутся транзакциями (`createInvitation`, `acceptInvitationAsMember`, `registerWithInvitation`); смена роли и удаление сначала пишут документ организации, поэтому два одновременных запроса конфликтуют, и проверка «последний владелец» второго видит результат первого.
* Демо-набор (`npm run db:seed`) содержит студию `Demo Studio` с тремя учётными записями по ролям, `demo-owner@`, `demo-operator@` и `demo-viewer@revamp-demo.test`, и общим паролем `demo-owner-password`: локальная тестовая учётная запись, сид не работает с чужими базами (`assertLocalSeedTarget`).

---

## 5. Спецификация REST API (Express.js)

Полная спецификация для разработчиков — OpenAPI 3.0.3 в [`api-docs/reference/openapi.yaml`](api-docs/reference/openapi.yaml) с руководствами в [`api-docs/`](api-docs/README.md); при изменении API обновляются оба места.

Базовый путь: `/api/v1`. Тела запросов и query-параметры валидируются Zod-схемами из `@revamp/validation` (`validateBody` / `validateQuery`). Ответы: `{ success: true, data }` или `{ success: false, error: { code, message, details? } }`. Эндпоинты с пометкой *(план)* описаны в первоначальном дизайне, но еще не реализованы.

**Формат ошибок (REV-63).** Все ошибки API имеют один формат: `{ success: false, error: { code, message, details? } }` (`IApiErrorResponse` из `@revamp/shared-types`). `code` — машиночитаемый код из `API_ERROR_CODES`, по нему клиент выбирает поведение; `message` — текст для оператора; `details` — необязательный контекст (например, `{ status }` лида или список ошибок Zod). Маршруты и сервисы не пишут JSON ошибок сами, а бросают `AppError(statusCode, code, message, details?)`; ответ формирует только `errorHandler`. Дашборд читает только `error.code` / `error.message` и бросает `ApiError` (`message`, `status`, `code`, `details`).

**Типы ответов в дашборде (REV-67).** Дашборд не объявляет форму ответов заново: лид, аудит и проект MVP типизированы как `Serialized<ILead>`, `Serialized<IAudit>`, `Serialized<IMvpProject>` (`Serialized<T>` из `@revamp/shared-types` превращает `Date` в ISO-строку, как в JSON). Мапперы читают только поля, которые возвращает API; лид без `_id` считается некорректным ответом. `GET /leads` не возвращает id аудита, поэтому дашборд запрашивает `GET /audits/:id` с id лида, и API отдает последний аудит лида.

| HTTP | `code` | Когда |
|---|---|---|
| `400` | `VALIDATION_ERROR` | Тело, query или params не прошли Zod-схему; `message` — первая ошибка (`path: message`), `details.issues` — все ошибки Zod |
| `400` | `INVALID_ID` | Неверный ObjectId (Mongoose `CastError` или проверка в маршрутах `/outreach`, `POST /mvp/:id/edit`, `PATCH /mvp/:id/tokens` и `POST /mvp/:id/versions/:n/restore`) |
| `400` | `INVALID_JSON` | Тело запроса — невалидный JSON |
| `413` | `PAYLOAD_TOO_LARGE` | Тело больше лимита `express.json` (10 МБ) |
| `409` | `DUPLICATE` | Нарушение уникального индекса MongoDB (код `11000`) |
| `404` | `NOT_FOUND` | Неизвестный маршрут |
| `500` | `INTERNAL` | Непредвиденная ошибка; в production `message` = `Internal server error` |
| `401` | `UNAUTHENTICATED` | Нет токена `Authorization: Bearer`, токен неверный или просрочен, либо пользователь, членство или организация из токена больше не существуют (`GET /auth/me`) (REV-206) |
| `401` | `INVALID_CREDENTIALS` | `POST /auth/login`: неверный пароль или неизвестный e-mail; ответ один и тот же (REV-206) |
| `403` | `FORBIDDEN` | Роль не позволяет действие: запись у `viewer`, любой запрос `/organization/*` у не-владельца (REV-207), любой запрос `/admin/*` у пользователя не из `PLATFORM_ADMIN_EMAILS` (REV-232) |
| `409` | `ALREADY_MEMBER` | Приглашение на адрес, который уже принадлежит участнику, или принятие приглашения участником студии (REV-207) |
| `409` | `LAST_OWNER` | Понижение или удаление последнего владельца студии (REV-207) |
| `404` | `MEMBER_NOT_FOUND` | В студии нет такого участника (REV-207) |
| `404` | `INVITATION_NOT_FOUND` | Неизвестный токен или id приглашения (REV-207) |
| `410` | `INVITATION_EXPIRED` | Приглашение просрочено, уже использовано или отозвано (REV-207) |
| `403` | `INVITATION_EMAIL_MISMATCH` | Приглашение выдано на другой адрес, чем у входящего пользователя (REV-207) |
| `403` | `REGISTRATION_CLOSED` | `POST /auth/register` без приглашения при `REGISTRATION_MODE=invite` (REV-211) |
| `503` | `AUTH_UNAVAILABLE` | `POST /auth/register`: хранилище лимитов недоступно (вход при этом пропускается) (REV-211) |
| `409` | `EMAIL_TAKEN` | `POST /auth/register`: аккаунт с таким e-mail уже есть (уникальный индекс `users.email`, любой регистр) (REV-206) |
| `400` | `INVALID_URL` | `POST /leads`: `originalUrl` не разбирается как URL |
| `409` | `LEAD_ALREADY_EXISTS` | `POST /leads` и импорт: у студии вызывающего уже есть лид на этот сайт (бизнес), `details.leadId` (REV-208) |
| `409` | `CONTACT_RIGHT_HELD` | `POST /leads` и импорт: право на контакт держит другая студия, `details.expiresAt`; другая студия не называется (REV-225) |
| `409` | `BUSINESS_IN_COOLDOWN` | `POST /leads` и импорт: право на этот бизнес недавно закончилось, идёт охлаждение для всех студий, `details.availableAt` (REV-225) |
| `409` | `BUSINESS_OPTED_OUT` | `POST /leads` и импорт (REV-225), `POST /outreach/:id/approve` (REV-227): бизнес или его контактный адрес отказался от писем |
| `404` | `LEAD_NOT_FOUND` | Лид не найден (`/leads/:id`, `/audits/trigger`, `/mvp/generate`, `POST /mvp/:id/edit`, `PATCH /mvp/:id/tokens`, `POST /mvp/:id/versions/:n/restore`, `/outreach/*`) |
| `409` | `LEAD_NOT_AUDITABLE` | `POST /audits/trigger`: лид не в `QUEUED` / `AUDIT_FAILED` или изменился во время постановки; `details.status` |
| `404` | `AUDIT_NOT_FOUND` | `GET /audits/:id` |
| `503` | `EMAIL_QUEUE_UNAVAILABLE` | `POST /outreach/:id/approve`: одобрение записано, но задача отправки не поставилась в очередь за 5 с; лид и кампания возвращены в `NEEDS_APPROVAL`, `details.leadId` (REV-203) |
| `503` | `QUEUE_UNAVAILABLE` | Очередь (Redis) недоступна или не ответила за 5 с (REV-317): `PATCH /mvp/:id/tokens`, `POST /mvp/:id/edit`, `POST /mvp/:id/versions/:n/restore` (`message` говорит, если изменение еще может быть опубликовано), `POST /mvp/generate` (лид возвращен в прежний статус с `generationError`, `details.leadId`), `POST /outreach/:id/test`, `POST /discovery`, `GET /discovery/:jobId`, `POST /discovery/:jobId/import` |
| `503` | `AUDIT_QUEUE_UNAVAILABLE` | `POST /leads`, `POST /audits/trigger`, импорт из поиска: лид сохранен, но задача аудита не поставилась в очередь за 5 с; лид переведен в `AUDIT_FAILED`, `details.leadId` (REV-202) |
| `400` | `LLM_PROVIDER_NOT_ALLOWED` | `POST /mvp/generate`: dev-only провайдер в production |
| `404` | `NO_COMPLETED_AUDIT` | `POST /mvp/generate`: у лида нет завершенного аудита |
| `409` | `MVP_GENERATION_NOT_ALLOWED` | `POST /mvp/generate`: статус лида не позволяет генерацию или лид изменился во время постановки; `details.status` |
| `409` | `MVP_ALREADY_GENERATED` | `POST /mvp/generate`: MVP уже есть, а `forceRegenerate` не задан; `details.status` |
| `404` | `MVP_NOT_FOUND` | `GET /mvp/:id`, `POST /mvp/:id/edit`, `PATCH /mvp/:id/tokens`, `POST /mvp/:id/versions/:n/restore` |
| `409` | `MVP_EDIT_NOT_ALLOWED` | `POST /mvp/:id/edit`, `PATCH /mvp/:id/tokens`, `POST /mvp/:id/versions/:n/restore`: лид не в `NEEDS_APPROVAL`; `details.status` (REV-85, REV-139) |
| `502` | `MVP_EDIT_FAILED` | `POST /mvp/:id/edit`, `PATCH /mvp/:id/tokens`, `POST /mvp/:id/versions/:n/restore`: ничего не опубликовано — задача упала или модель не дала страницы; `message` содержит причину, `details.reason` (`not_configured`, `call_failed`, `invalid_page`) и `details.problems` (коды `MVP_PAGE_CHECKS` с пояснениями) (REV-85, REV-139) |
| `409` | `MVP_PREVIOUS_GENERATOR` | `POST /mvp/:id/edit`, `PATCH /mvp/:id/tokens`, `POST /mvp/:id/versions/:n/restore`: MVP сделан прежним генератором (нет `page`/`theme`), к нему применима только перегенерация (REV-139) |
| `404` | `MVP_VERSION_NOT_FOUND` | `POST /mvp/:id/versions/:n/restore`: версии `n` нет в `MvpProject.versions` (REV-139) |
| `409` | `MVP_VERSION_UNUSABLE` | `POST /mvp/:id/versions/:n/restore`: версия не проходит проверку страницы по текущему аудиту (например, `{{hours}}` без часов работы); `details.problems`, ничего не опубликовано (REV-139) |
| `504` | `MVP_EDIT_TIMEOUT` | `POST /mvp/:id/edit`, `PATCH /mvp/:id/tokens`, `POST /mvp/:id/versions/:n/restore`: задача не завершилась за время ожидания (REV-85; с REV-139 — 420 с на изменение, 120 с на цвета, шрифты и восстановление). Воркер начинает публикацию, только если до конца ожидания осталось больше `PUBLISH_MARGIN_MS` (90 с), иначе ничего не публикует и API отвечает `502 MVP_EDIT_FAILED`; если задача уже выполнялась, `message` говорит, что изменение еще может быть опубликовано |
| `404` | `PREVIEW_NOT_FOUND` | `GET /mvp/preview/:slug` |
| `409` | `LEAD_NOT_AWAITING_APPROVAL` | `POST /outreach/:id/approve`: лид не в `NEEDS_APPROVAL` |
| `409` | `LEAD_NOT_REJECTABLE` | `POST /outreach/:id/reject`: outreach уже одобрен или лид закрыт |
| `409` | `NO_CONTACT_EMAIL` | `POST /outreach/:id/approve`: у лида нет e-mail |
| `409` | `SENDER_NOT_CONFIGURED` | `POST /outreach/:id/approve`, `POST /outreach/:id/test`: у студии нет отправителя (REV-221) |
| `409` | `CONTACT_RIGHT_REQUIRED` | `POST /outreach/:id/approve`: у студии нет действующего права на контакт с бизнесом лида, `details.expiredAt` — когда закончилось последнее (REV-226) |
| `409` | `MARKETING_CONSENT_REQUIRED` | `POST /outreach/:id/approve`: лид в Польше (`countryCode` `PL`, или домен `.pl` без страны), а согласия владельца нет; ничего не пишется, `details.country` (REV-298) |
| `409` | `LEGAL_PERSON_CONFIRMATION_REQUIRED` | `POST /outreach/:id/approve`: лид в Литве без согласия владельца, а оператор не подтвердил `recipientIsLegalPerson: true`; ничего не пишется, `details.country` (REV-298) |
| `404` | `LOT_NOT_FOUND` | `POST /admin/lots/:id/open`, `POST /admin/lots/:id/withdraw`: лота нет (REV-232) |
| `409` | `LOT_NOT_ELIGIBLE` | `POST /admin/lots`, `POST /admin/lots/:id/open`: бизнес отказался от писем, удерживается студией или в охлаждении, либо у него нет города (REV-232) |
| `409` | `LOT_ALREADY_LIVE` | `POST /admin/lots`: у бизнеса уже есть живой лот (`DRAFT`, `OPEN`, `RESERVED`) (REV-232) |
| `409` | `LOT_NOT_PRICEABLE` | `POST /admin/lots`: аудит не измерил ни одного сигнала цены (REV-232) |
| `409` | `LOT_TRANSITION_NOT_ALLOWED` | `POST /admin/lots/:id/open`, `POST /admin/lots/:id/withdraw`: статус лота не допускает изменение (`open` — только из `DRAFT`) (REV-232) |
| `404` | `PLATFORM_AUDIT_NOT_FOUND` | `GET /admin/platform-audits/:id`: аудита нет или это аудит лида студии (REV-232) |
| `409` | `NO_COMPLETED_PLATFORM_AUDIT` | `POST /admin/lots`: у бизнеса нет завершённого аудита (REV-232) |
| `429` | `RATE_LIMITED` | Превышен лимит запросов: `GET /lots` на студию (REV-233), вход, регистрация и публичная проверка (REV-211, REV-254), весь API на IP-адрес и маршруты `/track` на IP и на токен кампании (REV-195); `details.retryAfterSeconds`, заголовок `Retry-After` |
| `503` | `LISTINGS_UNAVAILABLE` | `GET /lots`: хранилище лимита (Redis) недоступно или не ответило за 500 мс; запрос отклоняется, а не пропускается (REV-233) |
| `404` | `INTEREST_NOT_FOUND` | `DELETE /interests/:id`: интереса нет или он другой студии (REV-236) |
| `409` | `INTEREST_ALREADY_EXISTS` | `POST /interests`: у студии уже есть такая пара ниша и город, `details.interestId` — её собственный интерес (REV-236) |
| `409` | `INTEREST_LIMIT_REACHED` | `POST /interests`: у студии уже 50 интересов (REV-236) |
| `503` | `PAYMENTS_NOT_CONFIGURED` | `POST /lots/:id/reserve`, `POST /payments/webhook`: на сервере нет ключей Stripe; подставной оплаты нет, ничего не пишется (REV-234) |
| `502` | `PAYMENT_PROVIDER_ERROR` | `POST /lots/:id/reserve`, `GET /reservations/:id`: Stripe не создал или не отдал платёж; резервирование отменено (REV-234) |
| `409` | `LOT_NOT_AVAILABLE` | `POST /lots/:id/reserve`: лота нет, он не выпущен, уже зарезервирован, продан или снят, либо бизнес нельзя купить; один ответ на все случаи (REV-234) |
| `409` | `RIGHTS_LIMIT_REACHED` | `POST /lots/:id/reserve`: у студии уже `MAX_PURCHASED_RIGHTS_PER_STUDIO` (10) купленных прав и ожидающих удержаний (REV-234) |
| `503` | `CAPTCHA_NOT_CONFIGURED` | `POST /public/checks`: на сервере нет `TURNSTILE_SECRET_KEY`; проверка капчи не пропускается, ничего не пишется (REV-254) |
| `400` | `CAPTCHA_FAILED` | `POST /public/checks`: Cloudflare Turnstile отклонил токен (REV-254) |
| `503` | `CAPTCHA_UNAVAILABLE` | `POST /public/checks`: Turnstile не ответил, ответил не 2xx или за 5 с (REV-254) |
| `503` | `CHECKS_UNAVAILABLE` | `/public/checks`: хранилище лимита (Redis) недоступно; запрос отклоняется, а не пропускается (REV-254) |
| `503` | `RATE_LIMIT_UNAVAILABLE` | Хранилище общего лимита API или лимитов `/track` недоступно и лимит закрыт при сбое. Сейчас эти лимиты пропускают запрос при сбое Redis, поэтому код не возвращается (REV-195) |
| `404` | `OWNER_REQUEST_NOT_FOUND` | `GET /public/checks/:viewToken`: заявки нет или срок её ссылки истёк; один ответ на оба случая (REV-254) |
| `400` | `OWNER_ADDRESS_NOT_ALLOWED` | `POST /public/checks/:viewToken/confirmations`: адрес не найден на сайте и не на домене бизнеса (для бесплатной почты — только адрес с сайта) (REV-255) |
| `409` | `OWNER_REQUEST_WRONG_STATE` | `POST /public/checks/:viewToken/confirmations`: заявка не в `AUDITED` / `CONFIRMATION_SENT`, `details.status` (REV-255) |
| `400` | `OWNER_CONFIRMATION_INVALID` | `POST /public/confirm`: токен неизвестен, уже использован, истёк или заявка истекла; один ответ на все случаи (REV-255) |
| `409` | `OWNER_PREVIEW_NOT_RETRYABLE` | `POST /public/checks/:viewToken/preview/retry`: прототип не в `FAILED` (ещё не начат, в работе, готов) или провал не повторяется (`demo_data`, `offer_invalid`), `details.status` (REV-256, REV-302) |
| `409` | `OWNER_PREVIEW_RETRY_LIMIT` | `POST /public/checks/:viewToken/preview/retry`: заявка уже использовала `OWNER_PREVIEW_MAX_ATTEMPTS` (3) генерации (REV-256) |
| `409` | `OWNER_CONSENT_NOT_ALLOWED` | `POST /public/checks/:viewToken/consent`: заявка не в `CONFIRMED`, `details.status` (владелец и так видит свой статус); повтор для `CONSENTED` — тот же `200` (REV-257) |
| `409` | `OWNER_CONSENT_TEXT_OUTDATED` | `POST /public/checks/:viewToken/consent`: версия текста не текущая, `details.textVersion` — текущая (REV-257) |
| `409` | `OWNER_CONSENT_UNAVAILABLE` | `POST /public/checks/:viewToken/consent`: по аудиту заявки нет ни одного измеренного сигнала цены, полосы нет; ничего не записано (REV-257) |
| `400` | `OWNER_WITHDRAWAL_INVALID` | `POST /public/withdrawals`, `/public/withdrawals/lookup`: токен отзыва неизвестен или заменён повторным подтверждением; один ответ на оба случая (REV-258) |
| `409` | `OWNER_WITHDRAWAL_NOT_ALLOWED` | `POST /public/withdrawals`: заявка не в `CONSENTED` и не в `WITHDRAWN`, `details.status`; повтор для `WITHDRAWN` — тот же `200` (REV-258) |
| `503` | `OWNER_PREVIEW_QUEUE_UNAVAILABLE` | `POST /public/checks/:viewToken/preview/retry`: очередь прототипов недоступна; прототип остаётся `FAILED` и повторяемым (REV-256) |
| `404` | `RESERVATION_NOT_FOUND` | `GET /reservations/:id`, `POST /reservations/:id/cancel`: удержания нет или оно другой студии (REV-234) |
| `409` | `RESERVATION_NOT_PENDING` | `POST /reservations/:id/cancel`: удержание уже не ожидает оплаты (REV-234) |
| `400` | `INVALID_WEBHOOK_SIGNATURE` | `POST /payments/webhook`: подпись `Stripe-Signature` отсутствует или не сходится с телом (REV-234) |
| `409` | `SCAN_ALREADY_ACTIVE` | `POST /admin/scans`: у этой ниши и города уже есть сканирование в `QUEUED` или `RUNNING` (REV-237) |
| `409` | `SCAN_TOO_RECENT` | Сканирование области было недавно (`details.availableAt`). Окно повтора действует только для запуска по спросу, и тот пропускается молча; у `POST /admin/scans` окна нет, поэтому клиент API этот код сейчас не получает (REV-237) |
| `400` | `RELEASE_TIME_NOT_ALLOWED` | `POST /admin/lots/:id/open`: `releaseAt` не равен слоту выпуска или в прошлом (REV-237) |
| `404` | `OUTBOX_NOT_FOUND` | `GET /outreach/:id/outbox`: для лида не записано ни одного письма (REV-221) |
| `504` | `EMAIL_TEST_TIMEOUT` | `POST /outreach/:id/test`: воркеры не ответили за 30 с |
| `502` | `EMAIL_SEND_FAILED` | `POST /outreach/:id/test`: воркер не смог собрать тестовое письмо |
| `404` | `DISCOVERY_JOB_NOT_FOUND` | `GET /discovery/:jobId`, `POST /discovery/:jobId/import` |
| `409` | `DISCOVERY_JOB_NOT_COMPLETED` | `POST /discovery/:jobId/import`: задача еще не завершена |
| `502` | `GEOCODING_UNAVAILABLE` | `GET /discovery/reverse-geocode`: сбой Nominatim |
| `404` | `PLACE_NOT_FOUND` | `GET /discovery/reverse-geocode`: место не найдено |

С REV-139 у страницы, написанной моделью, `PATCH /mvp/:id/tokens` принимает `UpdateMvpTokensSchema` `{ colors?: { primary, accent, bg, surface, text } | null, fonts?: { heading, body } | null }` (текст на `bg` и `surface` с контрастом не ниже 4,5:1, шрифты — пара из `MVP_FONT_CHOICES`, `null` снимает группу), а `POST /mvp/:id/edit` переписывает страницу моделью; обе задачи идут в `mvp-page-queue` (воркер по одной задаче). `PATCH /mvp/:id/layout` и `DELETE /mvp/:id/design` удалены, код `MVP_MODEL_DESIGNED` снят. Коды `MVP_LAYOUT_CHANGE_NOT_ALLOWED`, `MVP_PALETTE_CHANGE_NOT_ALLOWED`, `MVP_REBUILD_UNAVAILABLE` и `MVP_MODERNIZE_UNAVAILABLE` удалены вместе с прежним генератором (REV-141); у лидов, сгенерированных им, они могут остаться в `Lead.generationFailure`. Маршруты описаны в §5.2–5.3.

Исключения: `GET /health` отвечает `503` телом отчета о состоянии (`status: "degraded"`), а страницы отписки `/track/unsubscribe/:token` — HTML.

### 5.1. Управление лидами и аудитами (`/leads`, `/audits`)
| Метод | Эндпоинт | Описание | Body / Параметры |
|---|---|---|---|
| `POST` | `/auth/register` | **Публичный** (REV-206). Создать студию и её владельца одной транзакцией (`createOrganizationWithOwner`) и сразу войти. С `invitationToken` (REV-207) студия не создаётся: пользователь и членство с ролью из приглашения создаются одной транзакцией (`registerWithInvitation`), адрес должен совпасть с приглашением. `201 { token, user, organization, role }`; `400 VALIDATION_ERROR`; `409 EMAIL_TAKEN`; `404`/`410`/`403` коды приглашения | `RegisterSchema`: `{ email, password (10–128), organizationName (1–100) или invitationToken, name? }` |
| `GET` | `/organization/members` | **Только владелец** (REV-207). Участники студии (пользователь, роль, дата) и действующие приглашения (без токена) → `{ members, invitations }` | — |
| `POST` | `/organization/invitations` | **Только владелец.** Создать приглашение; прежнее действующее на тот же адрес отзывается. `201 { invitation, token }`: токен показывается один раз, в базе только SHA-256; `409 ALREADY_MEMBER` | `CreateInvitationSchema`: `{ email, role: owner \| operator \| viewer }` |
| `DELETE` | `/organization/invitations/:id` | **Только владелец.** Отозвать действующее приглашение своей студии; `404 INVITATION_NOT_FOUND` | — |
| `PATCH` | `/organization/members/:userId` | **Только владелец.** Сменить роль участника своей студии; `409 LAST_OWNER`, `404 MEMBER_NOT_FOUND` | `ChangeMemberRoleSchema`: `{ role }` |
| `DELETE` | `/organization/members/:userId` | **Только владелец.** Удалить участника из студии (аккаунт остаётся); `409 LAST_OWNER`, `404 MEMBER_NOT_FOUND`; неверный id — `400 INVALID_ID` (так же для `:id` приглашения и `:userId` в `PATCH`) | — |
| `GET` | `/invitations/:token` | **Публичный** (REV-207): токен в ссылке — секрет. Студия, адрес, роль и срок для страницы присоединения; `404 INVITATION_NOT_FOUND`, `410 INVITATION_EXPIRED` | — |
| `POST` | `/invitations/:token/join` | **Публичный** (REV-207): приглашённый, у которого уже есть аккаунт (в том числе удалённый из студии, которому вход не даёт студии), присоединяется по паролю аккаунта с приглашённым адресом. `200` с сессией приглашённой студии; `401 INVALID_CREDENTIALS` (неверный пароль и неизвестный адрес не различаются), `404`/`410`/`409` коды приглашения | `JoinInvitationSchema`: `{ password }` |
| `POST` | `/invitations/:token/accept` | Вошедший пользователь принимает приглашение; адрес должен совпасть, роль любая. `200` с сессией приглашённой студии; `403 INVITATION_EMAIL_MISMATCH`, `409 ALREADY_MEMBER`, `410 INVITATION_EXPIRED` | — |
| `POST` | `/auth/login` | **Публичный** (REV-206). Вход; `200` в том же виде, что регистрация; `401 INVALID_CREDENTIALS`; `401 UNAUTHENTICATED`, если пароль верный, но у пользователя нет членства или организации | `LoginSchema`: `{ email, password }` |
| `GET` | `/auth/me` | Текущий пользователь, организация и роль из базы, без токена в ответе, и `platformAdmin: boolean` (e-mail в `PLATFORM_ADMIN_EMAILS`, REV-232); `401 UNAUTHENTICATED` | — |
| `POST` | `/leads` | Создать лид для студии вызывающего (REV-208): общий `Business` сайта находится или создаётся; если у него уже есть `COMPLETED`-аудит, лид создаётся сразу `AUDITED` с этим аудитом и в очередь ставится генерация MVP, иначе лид и первый аудит (`QUEUED`) создаются в одной транзакции и аудит ставится в очередь; `409 LEAD_ALREADY_EXISTS` (`details.leadId`), если у студии уже есть лид на этот сайт; в той же транзакции студия получает право на контакт (`grantContactRight`, REV-225), иначе `409 CONTACT_RIGHT_HELD` / `BUSINESS_IN_COOLDOWN` / `BUSINESS_OPTED_OUT` и ничего не создаётся; `201` несёт `data.contactRight.expiresAt`; неудачная постановка аудита право не снимает (лид `AUDIT_FAILED`, повтор аудита продолжает его); если очередь не ответила за 5 с — лид `AUDIT_FAILED` и `503 AUDIT_QUEUE_UNAVAILABLE` (REV-202) | `CreateLeadSchema`: `{ businessName, originalUrl, contactEmail?, niche, city?, contactPhone?, ownerName?, operatorLocale? }` (без e-mail аудит берет его с сайта, REV-45) |
| `GET` | `/leads` | Список лидов с фильтрами и пагинацией (`pagination.total`); каждый лид несет краткую сводку полноты MVP (`completeness`) и право студии на контакт (`contactRight`: `{ expiresAt, active, endedAt?, endReason? }` или `null` — самое новое право студии на бизнес лида, одним запросом на страницу через `scope.rights`; чужое право не возвращается, REV-228). `search` ищет подстроку без учета регистра (спецсимволы экранируются). Дашборд загружает все страницы по `limit=100` (REV-43) | `?status=&niche=&complexity=&search=&page=&limit=` (`limit` ≤ 100, по умолчанию 20) |
| `GET` | `/leads/stats` | Счетчики по всей воронке без учета фильтров списка → `{ total, byStatus }` (`ILeadStats`); источник KPI-карточек дашборда (REV-43) | — |
| `GET` | `/leads/:id` | Детальная карточка лида + связанный аудит; `data.lead.contactRight` — то же представление права, что в списке (REV-228) | — |
| `POST` | `/audits/trigger` | Перезапуск аудита (новый документ `Audit`) для лида в `QUEUED` или `AUDIT_FAILED` (→ `QUEUED`); иначе `409 LEAD_NOT_AUDITABLE` (REV-62) | `{ leadId }` |
| `GET` | `/audits/:id` | Результаты аудита, метрики, ссылки на скриншоты | — |

### 5.2. Модуль генерации MVP (`/mvp`)
| Метод | Эндпоинт | Описание | Body / Параметры |
|---|---|---|---|
| `GET` | `/mvp/providers` | LLM-провайдеры и модели для генерации и доступность каждого по последнему отчету воркеров (REV-32) | — |
| `POST` | `/mvp/generate` | Запуск генерации/перегенерации MVP → `202 { jobId, status: 'GENERATING' }` | `GenerateMvpSchema`: `{ auditId, leadId?, forceRegenerate?, forceRedesign?, provider?, model?, operatorLocale? }`; `forceRedesign` (REV-124) — редизайн сложного сайта вместо предложения по стандартам |
| `GET` | `/mvp/:id` | Проект MVP по `_id`, `leadId`, `auditId` или `previewSlug` (с отчетом полноты); `404 MVP_NOT_FOUND`, если MVP нет (REV-45) | — |
| `GET` | `/mvp/preview/:slug` | Редирект на опубликованное превью с заголовками CSP / `X-Frame-Options`; `404 PREVIEW_NOT_FOUND`, если превью нет | — |
| `PATCH` | `/mvp/:id/tokens` | Цвета и шрифты оператора поверх темы страницы (REV-139) по `_id` проекта MVP: задача `controls` в `mvp-page-queue` (ожидание до 120 с) сохраняет `controls`, заново завершает сохраненную страницу и публикует ее без вызова модели и без новой версии. `200 { applied, mvp }`. `400 INVALID_ID`, `404 MVP_NOT_FOUND` / `LEAD_NOT_FOUND`, `409 MVP_PREVIOUS_GENERATOR`, `409 MVP_EDIT_NOT_ALLOWED` вне `NEEDS_APPROVAL`, `502 MVP_EDIT_FAILED`, `504 MVP_EDIT_TIMEOUT` | `UpdateMvpTokensSchema`: `{ colors?: { primary, accent, bg, surface, text } \| null, fonts?: { heading, body } \| null }` (текст на `bg` и `surface` ≥ 4,5:1, шрифты — пара `MVP_FONT_CHOICES`, `null` снимает группу) |
| `POST` | `/mvp/:id/versions/:n/restore` | Восстановление версии страницы, написанной моделью (REV-139): задача `restore` в `mvp-page-queue` (ожидание до 120 с) читает `v/<slug>/versions/<n>.html`, проверяет ее по текущему аудиту и публикует с текущими цветами и шрифтами оператора как новую версию `restore` (`from: n`). `200 { applied, version?, mvp }` (`applied: false, reason: 'unchanged'`, если страница та же). `400 VALIDATION_ERROR` / `INVALID_ID`, `404 MVP_NOT_FOUND` / `MVP_VERSION_NOT_FOUND`, `409 MVP_PREVIOUS_GENERATOR` / `MVP_EDIT_NOT_ALLOWED` / `MVP_VERSION_UNUSABLE`, `502 MVP_EDIT_FAILED`, `504 MVP_EDIT_TIMEOUT` | `MvpVersionParamsSchema`: `n` ≥ 1 |

Коды ошибок `POST /mvp/generate`: `400 VALIDATION_ERROR` (неизвестный провайдер или модель другого провайдера), `400 LLM_PROVIDER_NOT_ALLOWED` (dev-only провайдер в production; сейчас таких нет), `404 NO_COMPLETED_AUDIT` / `404 LEAD_NOT_FOUND`, `409 MVP_ALREADY_GENERATED` (MVP есть, а `forceRegenerate` не задан), `409 MVP_GENERATION_NOT_ALLOWED` (письмо уже в отправке или идет генерация).

Выбор аудита для генерации (REV-55): у лида может быть несколько аудитов (каждый повтор создает новый). `auditId` в запросе — id аудита или, если у дашборда его нет, id лида. Берется указанный аудит, если он `COMPLETED`, иначе самый новый `COMPLETED` аудит этого лида; `FAILED` или незавершенный аудит (без контента сайта) никогда не используется. API передает id найденного аудита в задачу `ai-gen-queue`, а AI- и deploy-воркеры загружают именно его (по тому же правилу, с проверкой `leadId`). Нет завершенного аудита — `404` в API и ошибка задачи в воркерах.

### 5.3. Модуль аутрича и подтверждения (HITL) (`/outreach`)
| Метод | Эндпоинт | Описание | Body / Параметры |
|---|---|---|---|
| `GET` | `/outreach/pending` | Лиды, ожидающие ручного подтверждения (`NEEDS_APPROVAL`) | — |
| `GET` | `/outreach/sender` | Отправитель студии вызывающего, для любой роли (REV-221): `{ configured, name?, address? }` | — |
| `PUT` | `/organization/sender` | Задать отправителя студии (только владелец, REV-221); пишет только организацию вызывающего; удалить отправителя нельзя, только сменить. `200` с тем же видом, что у `GET /outreach/sender` | `{ name, address }` |
| `GET` | `/outreach/:id/outbox` | Имитированное письмо лида (REV-221): `{ from, to, subject, headers, html, text, deliveryMode, sentAt }`. Через scope студии, ничего не пишет; `404 OUTBOX_NOT_FOUND`, если письма нет; `404 LEAD_NOT_FOUND` для чужого лида | — |
| `POST` | `/outreach/:id/approve`| **[HITL Action]** Одобрить: лид → `SCHEDULED`, письмо в `email-queue` с джиттером. Только из `NEEDS_APPROVAL`; лид и кампания пишутся одной транзакцией (`approveOutreachWithCampaign`, фильтр статуса), иначе `409 LEAD_NOT_AWAITING_APPROVAL` (REV-59). Если задача отправки не поставилась в очередь за 5 с, лид и кампания возвращаются в `NEEDS_APPROVAL` и ответ `503 EMAIL_QUEUE_UNAVAILABLE` (REV-203). `409 NO_CONTACT_EMAIL`, если у лида нет e-mail (REV-45); `409 SENDER_NOT_CONFIGURED`, если у студии нет отправителя (ничего не пишется и не ставится в очередь, REV-221); `409 BUSINESS_OPTED_OUT`, если бизнес отказался или контактный адрес лида в `suppressedaddresses` (под любым бизнесом; проверяется до права, REV-227); `409 CONTACT_RIGHT_REQUIRED` (`details.expiredAt`), если у студии нет действующего права на контакт с бизнесом лида (`requiresContactRight('SCHEDULED')`, право читается через `scope.rights`; ничего не пишется, REV-226); тестовой отправке право не нужно; правило страны (REV-298, `email-marketing-rules.ts`): Польша без согласия владельца — `409 MARKETING_CONSENT_REQUIRED`, Литва без согласия и без `recipientIsLegalPerson: true` — `409 LEGAL_PERSON_CONFIRMATION_REQUIRED` (оба с `details.country`, ничего не пишется), основание сохраняется в `EmailCampaign.legalBasis`; одобрение стирает `Lead.outreachError`; `404 LEAD_NOT_FOUND`. Дашборд присылает черновик в том виде, как его показывает превью, с подставленными переменными (REV-72). `body` — простой текст: он сохраняется в `bodyPlainText`, а в `bodyHtml` — экранированный HTML с абзацами, переносами строк и скрытым preheader (`draftToHtml` из `@revamp/shared-types`, та же функция, что у тестовой отправки). `subject` (1–300 символов) и `body` (1–20000) обязательны, текста по умолчанию нет: без них `400` и ничего не меняется (REV-61) | `{ subject, body, preheader?, approvedBy?, scheduleTime?, recipientIsLegalPerson? }` |
| `POST` | `/outreach/:id/reject` | Отклонить отправку (лид → `REJECTED`). Только до одобрения, атомарно; для `SCHEDULED` и далее, `REJECTED`, `UNSUBSCRIBED` — `409 LEAD_NOT_REJECTABLE` (REV-59); `404 LEAD_NOT_FOUND` | `{ reason: string }` |
| `POST` | `/mvp/:id/edit` | Изменение страницы своими словами (REV-85, REV-139) по `_id` проекта MVP: задача `change` в `mvp-page-queue`, API ждет до 420 с. Генератор страницы (режим `change`) получает текущую сырую страницу и слова оператора и возвращает всю страницу; `checkMvpPage` и один повтор, как у генерации; принятая страница публикуется как новая версия `change`. `200 { applied: true, version, mvp }` или `{ applied: false, reason: 'unchanged', mvp }`. `400 INVALID_ID`, `404 MVP_NOT_FOUND` / `LEAD_NOT_FOUND`, `409 MVP_PREVIOUS_GENERATOR`, `409 MVP_EDIT_NOT_ALLOWED`, `502 MVP_EDIT_FAILED` (ничего не опубликовано), `504 MVP_EDIT_TIMEOUT`. Статус лида не меняется | `EditMvpSchema`: `{ instruction: string (3–500, trim), operatorLocale? }` |
| `POST` | `/outreach/:id/test`   | Имитирует отправку текущего черновика (как в превью, с подставленными переменными) на почту оператора через `email-test-queue` и ждёт результата воркера до 30 с (REV-60, REV-221). Не проходит HITL-гейт, не добавляет пиксель открытий, ничего не доставляет и не меняет лид и `EmailCampaign`. `200` с `{ to, from, subject, simulated: true }`; `409 SENDER_NOT_CONFIGURED`, если у студии нет отправителя; `502 EMAIL_SEND_FAILED`, если воркер не собрал письмо; `504 EMAIL_TEST_TIMEOUT`, если воркеры не ответили (ожидающая задача удаляется); `503 QUEUE_UNAVAILABLE`, если очередь недоступна (REV-317); `404 LEAD_NOT_FOUND`; `400` для неверного id или тела | `{ testEmail, subject, body, preheader? }` |
| `PUT` | `/outreach/:id/draft` | Сохранение черновика без отправки (REV-196). Черновик пишется в `Lead.outreachDraft` (`{ subject, preheader?, body, savedAt }`) как текст шаблона с `{{переменными}}`; HTML по-прежнему собирается только при одобрении. Одна атомарная запись с фильтром `OUTREACH_APPROVABLE_STATUSES`; статус лида, кампания и очереди не меняются, ничего не отправляется (HITL). `200 { leadId, savedAt }`; `400 INVALID_ID` или ошибка валидации; `404 LEAD_NOT_FOUND` (и для лида чужой студии); `409 LEAD_NOT_AWAITING_APPROVAL`; зритель — `403`. Дашборд сохраняет черновик через 1 с после правки оператора (никогда при открытии, только роли с записью) и восстанавливает его после перезагрузки | `SaveOutreachDraftSchema` (strict): `{ subject (≤300), preheader? (≤300), body (≤20000) }`, пустые строки допустимы |

### 5.4. Поиск локальных бизнесов (`/discovery`) — REV-26…REV-29
| Метод | Эндпоинт | Описание | Body / Параметры |
|---|---|---|---|
| `POST` | `/discovery` | Поставить поиск в `discovery-queue` → `202 { jobId }` | `StartDiscoverySchema`: `{ provider: 'osm'\|'google', niche, location, keyword?, limit (1-100, по умолч. 20), excludeDomains? (до 1000 доменов, REV-107) }` |
| `GET` | `/discovery/reverse-geocode` | Координаты браузера → `"City, Country"` через Nominatim (уровень города); `404 PLACE_NOT_FOUND` если не найдено, `502 GEOCODING_UNAVAILABLE` при сбое Nominatim | `?lat&lng&lang` |
| `GET` | `/discovery/:jobId` | Состояние задачи (`waiting`/`active`/`completed`/`failed`/…), параметры, кандидаты; `new`-кандидаты перепроверяются по текущим лидам | — |
| `POST` | `/discovery/:jobId/import` | Импорт выбранных кандидатов как лидов; данные берутся только из результата задачи; `404 DISCOVERY_JOB_NOT_FOUND` неизвестная задача, `409 DISCOVERY_JOB_NOT_COMPLETED` задача не завершена | `ImportDiscoverySchema`: `{ externalIds: string[] (1-100), operatorLocale? }` (`operatorLocale` — `OperatorLocaleSchema`: en, ru, be, pl, lt; REV-162) |

### 5.5. Трекинг активности и аналитика (`/track`, `/health`)
| Метод | Эндпоинт | Описание |
|---|---|---|
| `GET` | `/track/open/:token.gif` | 1x1 прозрачный пиксель отслеживания открытия письма (лид → `OPENED`) |
| `GET` | `/track/click/:token` | Редирект на демо-сайт с логированием клика (лид → `CLICKED`) |
| `POST` | `/track/mvp-event` | Beacon API: время на странице, скролл, клики в демо (лид → `ENGAGED`) |
| `GET` | `/track/unsubscribe/:token` | HTML-страница подтверждения отписки с кнопкой (POST на тот же адрес); ничего не меняет, чтобы сканеры ссылок не отписывали получателей (RFC 8058). «Вы отписаны», если отписка уже была; `404` для неизвестного токена (REV-73) |
| `POST` | `/track/unsubscribe/:token` | One-click отписка (RFC 8058, тело `List-Unsubscribe=One-Click`) и кнопка подтверждения: лид и `EmailCampaign` → `UNSUBSCRIBED`, `unsubscribedAt`, событие `unsubscribe`; затем для всех студий (REV-227, `recordBusinessOptOut`, одна транзакция): бизнес → `optedOutAt`, SHA-256 адреса получателя → `suppressedaddresses`, действующее право заканчивается (охлаждение с момента отписки), все лиды бизнеса → `UNSUBSCRIBED`, их неотправленные кампании (`DRAFT`, `NEEDS_APPROVAL`, `APPROVED`, `SCHEDULED`) → `UNSUBSCRIBED`; отправленные остаются историей; поставленные задачи останавливает HITL-гейт воркера. Ответ и страницы не меняются; `200`, идемпотентно (повтор достраивает прерванную отписку); `404` для неизвестного токена без изменений (REV-73) |
| `GET` | `/track/revamp-tracker.js` | Скрипт трекинга для страниц MVP (`Cross-Origin-Resource-Policy: cross-origin`, чтобы страница из хранилища могла его загрузить) |
| `GET` | `/health` | Проверка доступности API, MongoDB и Redis: `200` (`status: "ok"`), когда MongoDB `connected` и Redis `ready`/`connect`; иначе `503` с тем же телом (`status: "degraded"`, в `services` — фактические статусы), чтобы Docker `HEALTHCHECK` (`curl -f`) перезапускал контейнер без БД (REV-66). Поле `release` — тег образа (первые 12 знаков коммита, переменная `RELEASE`, иначе `unknown`); по нему job Deploy проверяет снаружи, что публичный адрес отдаёт только что выкаченный релиз (REV-276) |
| `GET` | `/analytics/overview` | Аналитика студии (REV-196), для любой роли: `{ leads: { total, byStatus }, emails: { sent, opened, clicked, openRate, clickRate }, score: { scoredLeads, average } }`. Три агрегации через scope студии: лиды по статусу (каждый статус `LEAD_STATUSES`, 0 если нет), кампании с `sentAt`, `metrics.openedAt`, `metrics.clickedAt`, лиды с числовым `totalScore`. Доли (0..1) и среднее (1 знак) считает код, не модель; на пустых данных — нули. Страница дашборда `/analytics` показывает «—» вместо 0 %, когда делить не на что, и помечает письма как имитированные (REV-221) |

**Завершение работы API (REV-66):** по `SIGTERM`/`SIGINT` сервер перестаёт принимать запросы и сразу закрывает простаивающие keep-alive сокеты; незавершённые запросы получают 5 с, после чего соединения закрываются принудительно. Затем закрываются очереди BullMQ (и `QueueEvents` тестовых писем и изменений MVP, REV-85), соединение Redis и MongoDB, процесс завершается с кодом `0`. Если шаг зависает, через 8 с (меньше 10 с по умолчанию у `docker stop`) процесс завершается с кодом `1`.

**CORS для `/track/*` (REV-52):** кроме `CORS_ORIGIN` дашборда, разрешены origin хранилища MVP (`S3_ENDPOINT` локально) и `https://{PREVIEW_DOMAIN}`. `navigator.sendBeacon` всегда отправляет запрос с `credentials: include`, поэтому ответ содержит `Access-Control-Allow-Credentials: true` при явном списке origin (не `*`). Остальные маршруты API доступны только `CORS_ORIGIN`.

### 5.6. Платформенный администратор и лоты (`/admin`)
Платформенный администратор (REV-232) — вошедший пользователь, чей e-mail есть в `PLATFORM_ADMIN_EMAILS` (через запятую, без пробелов по краям, без учёта регистра; пустое значение — администраторов нет). Все маршруты `/admin/*` стоят за `requireAuth` и `requirePlatformAdmin`: остальным `403 FORBIDDEN`. Они работают только с записями платформы (общие аудиты, лоты), не с лидами студий.

| Метод | Эндпоинт | Описание | Body / Параметры |
|---|---|---|---|
| `POST` | `/admin/platform-audits` | Измерить сайт без лида. Бизнес находится или создаётся по домену. `201 { auditId, businessId, status, queued: true }` — задача `platform-audit` поставлена; `200` с `queued: false` — вернулся готовый `COMPLETED`-аудит или ещё идущий свежий; `503 AUDIT_QUEUE_UNAVAILABLE` (аудит помечен `FAILED`, `details.auditId`) | `CreatePlatformAuditSchema`: `{ url, businessName, niche, city }` |
| `GET` | `/admin/platform-audits/:id` | `{ auditId, businessId, status, scores, measurementErrors, completedAt, errorMessage? }`; `404 PLATFORM_AUDIT_NOT_FOUND` (и для аудита лида студии) | — |
| `POST` | `/admin/lots` | Лот `DRAFT` из самого нового `COMPLETED`-аудита бизнеса: `201` с лотом. `409 NO_COMPLETED_PLATFORM_AUDIT`, `LOT_NOT_PRICEABLE`, `LOT_NOT_ELIGIBLE`, `LOT_ALREADY_LIVE` | `CreateLotSchema`: `{ businessId }` |
| `POST` | `/admin/lots/:id/open` | `DRAFT` → `OPEN`; `releaseAt` — слот выпуска (REV-237: фиксированный час UTC, не в прошлом, иначе `400 RELEASE_TIME_NOT_ALLOWED`), по умолчанию ближайший слот. `200` с лотом; `404 LOT_NOT_FOUND`; `409 LOT_TRANSITION_NOT_ALLOWED`, `LOT_NOT_ELIGIBLE` (бизнес отказался или взят студией после создания лота) | `OpenLotSchema`: `{ releaseAt?: ISO-дата }` |
| `POST` | `/admin/lots/:id/withdraw` | Любой живой лот → `WITHDRAWN`, `withdrawReason: admin`. `200` с лотом; `404 LOT_NOT_FOUND`; `409 LOT_TRANSITION_NOT_ALLOWED` | — |
| `GET` | `/admin/refunds/failed` | REV-241: полные возвраты, у которых все три повтора не прошли (удержание `REFUNDING`), новые сбои первыми: `200 { data: [{ reservationId, tenantId, lotId, amountCents, currency, attempts, reason?, lastFailedAt, paymentIntentId }] }`, без данных карты. Администратор делает возврат в панели Stripe; событие `refund.updated` `succeeded` завершает удержание, и оно уходит из списка | — |
| `GET` | `/admin/lots` | Лоты, новые первыми: `200 { data: ILot[], pagination: { page, limit, total, totalPages } }`; `priceCents` — цена по аудиту, у `OPEN`-лотов с `releaseAt <= now` добавлено необязательное `currentPriceCents` (REV-242) | `AdminLotsQuerySchema`: `status?`, `page` (≥ 1, по умолчанию 1), `limit` (1–100, по умолчанию 20) |

Платформенный аудит и воркеры: сначала разворачиваются воркеры, потом API, иначе задача `platform-audit` останется без обработчика.

### 5.7. Замаскированные листинги лотов (`/lots`)
Витрина лотов для студий (REV-233): любой участник студии, включая `viewer`. Маршрут стоит за `requireAuth` и `requireWriter`; чтение разрешено всем ролям.

| Метод | Эндпоинт | Описание | Body / Параметры |
|---|---|---|---|
| `GET` | `/lots` | Открытые лоты с `releaseAt <= now`, новые первыми (`releaseAt` убыв., затем `_id`): `200 { items: MaskedLot[], total, page, limit }`. `MaskedLot` = `{ id, niche, city, band, priceCents (текущая цена, spec §3.9.8), currency, releaseAt (до минуты), signals: [{ signal, level: low \| medium \| high }] }`, разобран строгой `MaskedLotSchema` (лишнее поле — `500`, элемент не уходит). Группа (`niche`, `city`, `band`) с числом лотов меньше `LOT_LISTING_MIN_GROUP` (3) скрыта. Лимит на студию в Redis (фиксированное окно, `LOT_LISTING_RATE_LIMIT` 30 за `LOT_LISTING_RATE_WINDOW_SECONDS` 60): заголовки `RateLimit-Limit`, `RateLimit-Remaining`; `429 RATE_LIMITED` (`details.retryAfterSeconds`, `Retry-After`); при сбое Redis `503 LISTINGS_UNAVAILABLE` | `LotListingQuerySchema`: `niche?`, `city?` (без учёта регистра), `band?`, `page` (≥ 1), `limit` (1–50, по умолчанию 20) |

Порядок middleware: проверка query, затем лимит, затем обработчик, поэтому `400` бюджет не тратит. Цена лота (текущая, REV-242) округляется до `LOT_PRICE_STEP_CENTS` (500 по умолчанию, REV-233), `need`, сигналы и полоса не меняются. Индекс `lots.{ status, releaseAt: -1 }` обслуживает выборку. REV-257: `MaskedLot` получает `verifiedOwnerRequest` (владелец просил о контакте; бизнес по нему не узнать); входящий лот показывается и в группе меньше k и не считается в k (платформенные лоты считаются, лот без `origin` — платформенный), его цена не снижается и не зависит от шага. REV-124: `MaskedLot.offer` (`redesign` | `standards`) — класс сложности аудита лота (`$lookup` в `audits` после пагинации, только `siteComplexity.class`), переведённый `offerKindFor`; класс в ответ не попадает.

### 5.8. Интересы студий и спрос (`/interests`, `/admin/demand`)
Интересы (REV-236) читают все участники студии, создают и удаляют `owner` и `operator` (`requireWriter`). Спрос видит только администратор платформы.

| Метод | Эндпоинт | Описание | Body / Параметры |
|---|---|---|---|
| `GET` | `/interests` | Интересы своей студии, новые первыми, не больше 50: `200 { data: [{ id, niche, city, createdAt }] }` | — |
| `POST` | `/interests` | Добавить интерес: `201` с `{ id, niche, city, createdAt }`. `409 INTEREST_ALREADY_EXISTS` (`details.interestId` — собственный), `409 INTEREST_LIMIT_REACHED` (50; при гонке предел мягкий), `403` у `viewer` | `CreateInterestSchema` (строгая): `{ niche, city }`; город из одних невидимых символов — `400` |
| `DELETE` | `/interests/:id` | Удалить свой интерес: `200 { success: true }`; `404 INTEREST_NOT_FOUND` (нет или чужой), `400` на неверный id | — |
| `GET` | `/admin/demand` | **Только администратор платформы.** Спрос: `200 { data: [{ niche, city, studios }] }`, где `studios` — число разных студий; `city` — самое раннее написание (текст одной студии, видно только администраторам); без id; порядок: `studios` убыв., `niche`, `city` | `InterestDemandQuerySchema`: `niche?`, `minStudios` (1–1000, по умолчанию 1) |

### 5.9. Покупка лота (`/lots/:id/reserve`, `/reservations`, `/payments/webhook`)
Покупка (REV-234, эпик E3): студия резервирует открытый лот, платит PaymentIntent в Stripe (тестовый режим), а право на контакт выдаёт вебхук. Резервирование и отмена — `owner` и `operator` (`requireWriter`, `viewer` получает `403`); читают все участники. Без `STRIPE_SECRET_KEY` покупка отвечает `503 PAYMENTS_NOT_CONFIGURED`, подставной оплаты нет.

| Метод | Эндпоинт | Описание | Body / Параметры |
|---|---|---|---|
| `POST` | `/lots/:id/reserve` | Сравнение-и-замена `OPEN` → `RESERVED` и удержание `PENDING` на `LOT_RESERVATION_MINUTES` (10); PaymentIntent с ключом идемпотентности `reserve-<reservationId>`, только для карт (`allowed_payment_method_types: ['card']`, REV-238: карта проходит 3-D Secure в собственном окне Stripe, дашборду не нужен адрес возврата). `201 { reservationId, clientSecret, publishableKey?, expiresAt, amountCents, currency }`, где `amountCents` — текущая цена лота (REV-242); секрет отдаётся один раз и нигде не хранится. `409 LOT_NOT_AVAILABLE` (один ответ на любую причину), `409 RIGHTS_LIMIT_REACHED`, `502 PAYMENT_PROVIDER_ERROR` (удержание снято), `503 PAYMENTS_NOT_CONFIGURED`; лимит прав по студии выстроен в очередь | `LotIdParamsSchema`: `{ id }` |
| `GET` | `/reservations/:id` | Своё удержание: `{ id, lotId, status, expiresAt, amountCents, currency, leadId?, refundReason?, mvpQueued?, clientSecret? }`; `clientSecret` читается из Stripe и только у `owner` и `operator`, пока удержание `PENDING` и не истекло; `mvpQueued` — при `SUCCEEDED`. `404 RESERVATION_NOT_FOUND` (и чужое) | `ReservationIdParamsSchema`: `{ id }` |
| `POST` | `/reservations/:id/cancel` | Студия отказывается: лот снова `OPEN`, PaymentIntent отменяется. `200 { status: CANCELED }`; `409 RESERVATION_NOT_PENDING`; пришедшая позже оплата возвращается (`canceled`) | `ReservationIdParamsSchema` |
| `POST` | `/payments/webhook` | **Публичный**: подпись `Stripe-Signature` — учётные данные; тело читается сырым (`express.raw`, `express.json` этот путь не трогает), потому что подпись покрывает точные байты. `200 { success: true }`; `400 INVALID_WEBHOOK_SIGNATURE`; `503 PAYMENTS_NOT_CONFIGURED`; при сбое обработки 5xx, Stripe повторяет, каждый шаг идемпотентен. Обрабатываются `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `refund.updated`, `refund.failed` | сырое тело события Stripe |

**Вебхук.** Удержание находится по PaymentIntent, метаданные должны совпасть. `payment_intent.succeeded` (REV-235) только переводит удержание `PENDING` → `PAID` с `paidAt` и пишет `PAYMENT_SUCCEEDED` (лот остаётся `RESERVED`), затем ставит задачу `verify-purchase`; ничего не выдаётся. Право выдаёт задача после повторной проверки сайта: `completeLotPurchase` одной транзакцией (`PAID` → `SUCCEEDED`, лот → `SOLD`, лид, право `PURCHASE`). Бизнес, признанный недействительным, получает возврат: `PAID` → `REFUNDING` с `invalidReason`, лот `WITHDRAWN` (`invalid_business`), запись `BUSINESS_INVALID`, возврат с ключом `refund-<reservationId>`. Повтор того же или другого события — без действия. REV-258: `refund.updated` / `refund.failed` сначала ищутся по `RightRefund.refundId`; найденное событие частичного возврата переводит `RightRefund` (`CREATED` → `SUCCEEDED`, `FAILED` или `canceled` → `FAILED`; `SUCCEEDED` → `FAILED` тоже допустим) вместе с записью журнала и не трогает удержание. Если запись ещё не знает `refundId`, но `metadata.rightRefundId` в событии есть (воркер вызвал Stripe, но не записал `CREATED`), вебхук отвечает ошибкой 5xx и Stripe повторит событие, иначе оно было бы принято за возврат всего удержания. Оплата, которую нельзя выдать правом, возвращается; возврат помечается `REFUNDED`, только когда Stripe сообщил об успехе (`refund.updated`), а `refund.failed` пишет `REFUND_FAILED` и оставляет `REFUNDING` (автоматического повтора такого возврата пока нет, REV-241).

**Покупка (последовательность).**

```mermaid
sequenceDiagram
    autonumber
    actor St as Студия (owner/operator)
    participant UI as Дашборд
    participant API as API Gateway
    participant DB as MongoDB
    participant S as Stripe
    participant Q as lot-reservation-queue
    participant W as Reservation Worker
    participant M as ai-gen-queue

    St->>UI: Купить лот
    UI->>API: POST /lots/:id/reserve
    API->>DB: Транзакция: лот OPEN → RESERVED, LotReservation PENDING (предел прав, допустимость бизнеса)
    API->>S: PaymentIntent (ключ идемпотентности reserve-<reservationId>)
    API->>DB: paymentIntentId, запись PAYMENT_CREATED
    API->>Q: Задержанная задача reservation-expiry-<id> (на время удержания)
    API-->>UI: 201 { reservationId, clientSecret, expiresAt }
    UI->>S: Оплата картой (данные карты идут только в Stripe)
    alt Оплата прошла
        S->>API: POST /payments/webhook payment_intent.succeeded (подпись на сыром теле)
        API->>DB: Транзакция: PENDING → PAID (paidAt), PAYMENT_SUCCEEDED; лот остаётся RESERVED
        API->>Q: Задача verify-purchase (jobId verify-<id>, 4 попытки)
        UI->>API: GET /reservations/:id (поллинг)
        API-->>UI: PAID (оплата получена, сайт проверяется)
        Q->>W: verify-purchase: одна детерминированная загрузка главной страницы
        alt Сайт действителен
            W->>DB: Одна транзакция: PAID → SUCCEEDED, лот → SOLD, лид AUDITED, право PURCHASE
            W->>M: Задача генерации MVP (только для лида в AUDITED, mvpQueued)
            UI->>API: GET /reservations/:id
            API-->>UI: SUCCEEDED, leadId
        else Бизнес недействителен (closed, blocked, unreachable, redesigned)
            W->>DB: PAID → REFUNDING (invalidReason), лот → WITHDRAWN (invalid_business), BUSINESS_INVALID
            W->>S: Возврат (ключ refund-<reservationId>)
            S->>API: refund.updated succeeded
            API->>DB: REFUNDING → REFUNDED, запись REFUND_SUCCEEDED
        else Сбой проверки на последней попытке
            W->>DB: PAID → REFUNDING (verification_failed), лот → OPEN
            W->>S: Возврат
        end
    else Время вышло или отмена
        Q->>W: Задача истечения (и подмёт каждые 60 с)
        W->>DB: Транзакция: PENDING → EXPIRED, лот → OPEN
        W->>S: Отмена PaymentIntent
        Note over API,S: Оплата, пришедшая позже, возвращается (refundReason expired / canceled)
    else Оплату нельзя выдать правом
        S->>API: payment_intent.succeeded (лот снят, отказ бизнеса, не та сумма, право отказано)
        API->>S: Возврат (refund)
        S->>API: refund.updated succeeded
        API->>DB: REFUNDING → REFUNDED, запись REFUND_SUCCEEDED
        Note over API,S: refund.failed пишет REFUND_FAILED, удержание остаётся REFUNDING
        Note over W,S: REV-241: подмёт (e) повторяет возврат не чаще раза в час, не больше 3 раз (ключ refund-<reservationId>-<n>, REFUND_RETRY_CREATED); после третьего сбоя удержание видно в GET /admin/refunds/failed
    end
```

### 5.10. Сканирование по спросу и слоты выпуска (`/admin/scans`, `/lots/releases`)
Сканирования (REV-237) запускают интересы студий или администратор платформы; лоты открываются в опубликованные слоты.

| Метод | Эндпоинт | Описание | Body / Параметры |
|---|---|---|---|
| `GET` | `/lots/releases` | Каждый участник студии (читает и `viewer`), без лимита запросов: `200 { data: { hoursUtc: number[], next: ISO-даты[] } }` — часы выпуска (по умолчанию 9 и 17 UTC) и ближайшие 6 слотов | — |
| `POST` | `/admin/scans` | **Только администратор платформы.** Сканировать нишу и город сразу, без порога спроса: `201` со сканированием `QUEUED`. `409 SCAN_ALREADY_ACTIVE`; `503 AUDIT_QUEUE_UNAVAILABLE` (задача не поставлена, сканирование `FAILED`, область свободна, `details.scanId`) | `CreateScanSchema` (строгая): `{ niche, city }` |
| `GET` | `/admin/scans` | Сканирования, новые первыми: `200 { data: PlatformScan[], pagination: { page, limit, total, totalPages } }` | `AdminScansQuerySchema`: `status?`, `page`, `limit` (1–100, по умолчанию 20) |

Запуск по спросу в API нет: он происходит в фоне после `POST /interests` (§5.8) и никак не отражается в ответе студии. `SCAN_TOO_RECENT` внутри платформы только пропускает сканирование по спросу; администратор окно повтора обходит.

**Сканирование (последовательность).**

```mermaid
sequenceDiagram
    autonumber
    actor St as Студия
    participant API as API Gateway
    participant DB as MongoDB
    participant Q as discovery-queue
    participant W as Discovery Worker
    participant A as audit-queue
    participant AW as Audit Worker

    St->>API: POST /interests { niche, city }
    API->>DB: Сохранить интерес
    API-->>St: 201 (ответ не зависит от сканирования)
    API->>DB: Фон: сколько разных студий хотят нишу и cityKey
    alt Порог (3) набран, области нет активного сканирования и окна повтора
        API->>DB: requestScan: PlatformScan QUEUED (уникальный индекс на активное)
        API->>Q: platform-scan { scanId }
        Q->>W: processPlatformScan: QUEUED → RUNNING
        W->>W: runDiscovery, кандидаты new с предоценкой good / maybe, не больше 10
        loop Бизнес
            W->>DB: Пропуск: отказ, удержание, охлаждение, живой лот, demo-seed
            W->>DB: createPlatformAudit (или готовый COMPLETED-аудит)
            W->>A: platform-audit { scanId } (одна попытка)
        end
        W->>DB: Сканирование DONE со счётчиками
        A->>AW: platform-audit
        AW->>DB: Audit COMPLETED, createScanLot: цена по аудиту, лот DRAFT → OPEN
        Note over AW,DB: releaseAt = ближайший слот UTC (9, 17), не раньше чем через 60 минут
    end
    Note over St,API: До слота лот не виден в GET /lots и не покупается; GET /lots/releases публикует слоты
```

### 5.11. Проверка сайта владельцем (`/public/checks`) — E4, REV-254

Публичные маршруты без входа. Владелец бизнеса проверяет свой сайт; ответы не говорят, держит ли бизнес какая-либо студия, и не называют студий.

| Метод | Путь | Тело / параметры | Ответ |
| --- | --- | --- | --- |
| `POST` | `/public/checks` | `{ url, niche, city, captchaToken }` (`CreateOwnerCheckSchema`) | `201`: `{ viewToken, status, domain, niche, city, expiresAt, audit }`. `viewToken` (43 знака base64url) показывается один раз; хранится только его SHA-256 |
| `GET` | `/public/checks/:viewToken` | токен из ссылки | `200`: то же без `viewToken`, плюс `contactOptions` (`siteEmail`, `domain`) с `AUDITED`, `canConsent` и `consentOffer` (`textVersion`, `text` с подтверждённым адресом) только в `CONFIRMED`, `consent` (`at`, `textVersion`, `email`, `text` — точный сохранённый текст (REV-259), `withdrawnAt` у `WITHDRAWN`) в `CONSENTED` и `WITHDRAWN`, `canWithdraw` только в `CONSENTED` (REV-258: подсказка, что отзыв идёт по ссылке из письма) (REV-257; ни места размещения, ни лота, ни права, ни студии), `confirmation` (`email`, `expiresAt`, `confirmedAt`; токена нет) и `preview` (`status`, `url` только в `READY`, `waitingUntil` только в `WAITING`, `attempts`, `canRetry`, `message`) с `CONFIRMED`/`CONSENTED` (REV-256); `404 OWNER_REQUEST_NOT_FOUND` для неизвестной и истёкшей ссылки, `400` для токена не той формы |
| `GET` | `/public/captcha` | нет | `200`: `{ siteKey }` (`TURNSTILE_SITE_KEY`, публичный ключ виджета Turnstile для `/check`); `503 CAPTCHA_NOT_CONFIGURED`, если нет ключа сайта или `TURNSTILE_SECRET_KEY`; лимит просмотра (REV-259) |
| `POST` | `/public/checks/:viewToken/confirmations` | `{ email }` (`CreateOwnerConfirmationSchema`) | `201`: `{ status: 'CONFIRMATION_SENT', confirmation: { email, expiresAt } }`; письмо **записано** в платформенный outbox, не отправлено (REV-255) |
| `POST` | `/public/checks/:viewToken/consent` | `{ accepted: true, textVersion }` (`OwnerConsentSchema`, строгая) | `200`: вид заявки (`status: 'CONSENTED'`, `consent`); одинаковые статус и ключи при любом решении; повтор — тот же `200` без записи; `409 OWNER_CONSENT_NOT_ALLOWED`, `409 OWNER_CONSENT_TEXT_OUTDATED`, `409 OWNER_CONSENT_UNAVAILABLE`; лимит по IP как у проверки, без капчи (REV-257) |
| `POST` | `/public/withdrawals/lookup` | `{ token }` (`OwnerWithdrawalTokenSchema`, строгая, 43 знака base64url) | `200`: `IOwnerWithdrawalView` `{ state: 'CONSENTED' \| 'WITHDRAWN' \| 'NOT_CONSENTED', domain, consentedAt?, withdrawnAt? }`; `400 OWNER_WITHDRAWAL_INVALID`. Ничего не пишет; лимит по IP `PUBLIC_VIEW_RATE_LIMIT` (`owner-withdrawal-ip`), без капчи (REV-258) |
| `POST` | `/public/withdrawals` | `{ token }` | `200`: тот же вид; `CONSENTED` → `WITHDRAWN` и отказ бизнеса одной транзакцией, повтор — тот же `200` без записи; `400 OWNER_WITHDRAWAL_INVALID`, `409 OWNER_WITHDRAWAL_NOT_ALLOWED`. Ответ не называет права, возврата, лота и студии. Маршрута отзыва по `viewToken` нет (REV-258) |
| `POST` | `/public/confirm` | `{ token }` | `200`: `{ status: 'CONFIRMED' }`; `400 OWNER_CONFIRMATION_INVALID` (REV-255). Подтверждение ставит в очередь прототип и не падает, если очередь недоступна (REV-256) |
| `POST` | `/public/checks/:viewToken/preview/retry` | без тела | `202`: вид прототипа (`QUEUED`); `409 OWNER_PREVIEW_NOT_RETRYABLE`, `409 OWNER_PREVIEW_RETRY_LIMIT`, `503 OWNER_PREVIEW_QUEUE_UNAVAILABLE`; лимит по IP как у проверки (REV-256) |
| `GET` | `/admin/platform-emails` | `page`, `limit` | Администратор платформы: `{ data, pagination }`, новые первыми; только текст письма, без `html` (REV-255) |

Порядок `POST`: проверка тела → лимит по IP (`PUBLIC_CHECK_RATE_LIMIT`, 5 за `PUBLIC_CHECK_RATE_WINDOW_SECONDS`, 3600 с; IPv6 считается по /64) → Turnstile → лимит по домену (`PUBLIC_CHECK_DOMAIN_RATE_LIMIT`, 3 за 86400 с; с REV-261 считается по регистрируемому домену eTLD+1 из списка публичных суффиксов (`tldts`, включая частную секцию), так что `a.example.com` и `b.example.com` делят один лимит, а `clinic-a.github.io` — свой домен) → проверка адреса (только http/https, порт 80/443, без `user:pass@`, хост должен разрешаться только в публичные адреса; хранится только origin `scheme://host/`) → платформенный аудит. `GET` ограничен по IP отдельно (`PUBLIC_VIEW_RATE_LIMIT`, 120). За nginx `TRUST_PROXY_HOPS=1`, иначе все клиенты делили бы один лимит.

`audit` — только детерминированная сводка (`status`, `scores`, `webVitals`, `measurementErrors`, `completedAt`); у неудачного аудита вместо текста ошибки краулера фиксированная фраза «The audit of this site could not be completed». Проверка владельца берёт готовый `COMPLETED`-аудит только если его уже использовала заявка владельца этого бизнеса (`createPlatformAudit(…, { reuseCompleted: 'owner-checks' })`): аудит лида студии или аудит администратора / сканирования не показывается, иначе по мгновенному ответу было бы видно, что бизнес уже в работе или скоро станет лотом. Если очередь аудита недоступна — `503 AUDIT_QUEUE_UNAVAILABLE` без `details`, заявка не создаётся (слот домена при этом израсходован).

Заявка `OwnerRequest` живёт `OWNER_REQUEST_REPEAT_DAYS` (30) дней; после этого ссылка отвечает `404`, статус становится `EXPIRED` (кроме `CONSENTED`). Проверка адреса в API — только первый рубеж: браузер аудита сам не ходит во внутреннюю сеть ни через редирект, ни через подресурс, ни через смену DNS (REV-260, раздел «Безопасность»).

**Подтверждение адреса (REV-255).** Владелец выбирает адрес бизнеса: адрес, найденный аудитом на сайте, или любой адрес на домене бизнеса и его поддоменах (сравнение в punycode: `info@пример.рф` хранится как `info@xn--e1afmkfd.xn--p1ai`; `evil-example.com` и `example.com.evil.net` не проходят). Для бесплатной почты (`FREE_MAIL_DOMAINS`: gmail.com, mail.ru, yandex.by и др.) подходит только адрес с сайта. API в одной транзакции записывает одноразовый токен (хранится SHA-256, срок `OWNER_CONFIRMATION_HOURS`, 24 ч), переводит заявку в `CONFIRMATION_SENT` и кладёт письмо в коллекцию `PlatformEmail` с `deliveryMode: 'SIMULATED'`: ничего не отправляется (как и письма студий, REV-221). Ссылка — `${PUBLIC_APP_URL}/check/confirm#<token>`: токен во фрагменте не попадает в логи и `Referer`. Повторный запрос заменяет токен, старая ссылка перестаёт работать (переход `CONFIRMATION_SENT → CONFIRMATION_SENT`). Подтверждение — один атомарный фильтр, из двух одновременных выигрывает одно. Лимиты: по IP (тот же, что у проверки), по заявке и по адресу (`OWNER_CONFIRM_RATE_LIMIT`, 3 за `OWNER_CONFIRM_RATE_WINDOW_SECONDS`, сутки); два последних считают только попытки, прошедшие правило адреса и состояния, чтобы чужие отказы не блокировали владельца. Администратор видит письма на вкладке «Outbox» страницы администратора с меткой «Simulated – not delivered», только как текст.

**Прототип владельца (REV-256).** После подтверждения адреса API атомарно записывает `OwnerRequest.preview` (`QUEUED`, один раз) и ставит задачу `owner-preview` в `owner-preview-queue` (`jobId` = `owner-preview-<id>`, данные `{ ownerRequestId }` без `tenantId`: у заявки нет студии). Недоступная очередь не отменяет подтверждение: прототип записывается как `FAILED` (`queue_unavailable`), владелец повторяет. Бизнес с лидом `demo-seed` в очередь не ставится (`demo_data`, не повторяется). Воркер (раздел 6, п. 10) делает страницу тем же `MvpPageGenerator` и теми же проверками `checkMvpPage`, что и MVP студии, без трекера, самопроверки и судьи полноты, и публикует её в `revamp-demos` по ключу `owner-previews/<requestId>/<nonce>/index.html` (nonce — 16 случайных байт, base64url, чтобы адрес нельзя было угадать). В `GET` попадают только `status`, `url` (только `READY`), `waitingUntil` (только `WAITING`), `attempts`, `canRetry` и фиксированный `message`; текст сохранённой ошибки, ключ хранилища и источник повторного использования не показываются. Страница встраивается только в `<iframe sandbox="allow-scripts allow-same-origin">`. Повтор — не более `OWNER_PREVIEW_MAX_ATTEMPTS` (3) генераций на заявку, чтобы один владелец не израсходовал суточный лимит платформы.

**Сложный сайт владельца (REV-302).** Если аудит отнёс сайт к `COMPLEX`, воркер вместо прототипа строит кодом то же предложение по SEO и веб-стандартам, что и для лида студии (`decideOffer`, `buildStandardsOffer`, REV-124): проваленные проверки, готовый фрагмент кода к каждой, где есть проверенные данные, иначе совет, оценка до и после. Модель не вызывается, слот суточного лимита не занимается. Предложение записывается в `OwnerRequest.preview` (`kind: 'standards'`, `reasons`, `standards`), прототип сразу `READY` без файла и `url`. В `GET` к `preview` добавляется `offer` (`reasons`, `standards`) только в `READY`. Ошибка сборки — `FAILED` с кодом `offer_invalid`, повтор не предлагается. Готовый прототип того же бизнеса для сложного сайта не копируется: решение принимается до повторного использования.

**Отзыв согласия и пропорциональный возврат (REV-258).** Токен отзыва (32 случайных байта, base64url) создаётся вместе с каждым подтверждением адреса, хранится как `confirmation.withdrawTokenHash` и лежит сырым только в письме outbox (`<PUBLIC_APP_URL>/check/withdraw#<токен>`; фрагмент не попадает в журналы серверов); повторное подтверждение заменяет токен, срока у него нет. `withdrawOwnerConsent` (`@revamp/db`) в одной транзакции: пишет документ бизнеса первым (правило write-skew REV-257: отзыв, отписка, согласие и выдача по входящему лоту всегда конфликтуют, проигравший повторяет и видит результат победителя), переводит `CONSENTED` → `WITHDRAWN` атомарным фильтром (`OWNER_WITHDRAWABLE`), переводит так же все остальные `CONSENTED`-заявки бизнеса и вызывает `optOutInSession` с причиной `owner_withdrawal`. Тот же `optOutInSession` исполняет и отписку (`recordBusinessOptOut`); когда он заканчивает купленное право, `writePendingRightRefund` в той же транзакции пишет `RightRefund` в `PENDING`. API после коммита ставит задачу `partial-refund` (`queuePartialRefund`): ошибка очереди только логируется, откатов нет, подмёт воркеров её подхватит. Воркер вызывает Stripe: `refunds.list` по PaymentIntent (усыновляет возврат с `metadata.rightRefundId` этой записи) или `refunds.create` на `row.amountCents` с ключом идемпотентности `partial-refund-<rightId>`; отказ Stripe (`StripeInvalidRequestError`) — `FAILED`, любая другая ошибка повторяется BullMQ. Статусы `RightRefund` — `RIGHT_REFUND_TRANSITIONS`, каждая запись — сравнение-и-замена с записью журнала `PARTIAL_REFUND_*` (см. §6d). Лимит отзыва — свой, `owner-withdrawal-ip`.

**Согласие владельца и входящий лот (REV-257).** Согласие возможно из `CONFIRMED` (готовый прототип не нужен: без ключа LLM он не появится). Текст версии `v2` (`OWNER_CONSENT_TEXT_V2`, REV-259; `v1` — `OWNER_CONSENT_TEXT_V1` — остаётся в `OWNER_CONSENT_TEXT_VERSIONS` для сохранённых согласий; оба — черновики на английском до REV-176) называет платформу, одну студию, адрес, на который с владельцем свяжутся, и способ отозвать согласие; сервер подставляет подтверждённый адрес и хранит показанный текст дословно. API в одной транзакции (`recordOwnerConsent`, `@revamp/db`): переводит заявку `CONFIRMED → CONSENTED` атомарным фильтром (у двух одновременных запросов один победитель), снимает отказ бизнеса от писем и хэш подтверждённого адреса из списка отказавшихся, затем `placeOwnerConsent` решает по порядку: бизнес снова отказался (`BLOCKED_OPTED_OUT`); у студии действует право (`LINKED_TO_RIGHT`: право и лид этой студии получают согласие, лот не создаётся); входящий лот бизнеса уже есть (`JOINED_INBOUND_LOT`); платформенный лот оплачивают (`PENDING_RESERVATION`, размещение при окончании удержания); платформенный `DRAFT`/`OPEN`-лот снимается (`superseded_by_inbound`); создаётся лот `INBOUND` в `OPEN` с `releaseAt` в ближайший слот (после охлаждения, если оно идёт) по цене `INBOUND_LOT_PRICE_CENTS`. Полоса и сигналы берутся из `priceFromAudit` по аудиту заявки, без модели. Входящий лот продаётся прежним потоком (`reserveLot` → оплата → повторная проверка сайта → `completeLotPurchase`): право `INBOUND`, лид покупателя получает подтверждённый адрес. Хук окончания удержания (`applyPendingOwnerConsent`) выполняется в той же транзакции везде, где лот уходит из `RESERVED`. Письмо по-прежнему одобряет оператор студии (HITL): согласие ничего не отправляет.

**Публичные страницы владельца в дашборде (REV-259).** `/check`, `/check/r#<viewToken>`, `/check/confirm#<токен>`, `/check/withdraw#<токен>` обслуживает SPA без входа; токены лежат во фрагменте адреса (он не попадает ни в запрос к серверу, ни в `Referer`). Ключ виджета Turnstile браузер получает при запуске от `GET /public/captcha` из переменной `TURNSTILE_SITE_KEY` API, а не из сборки (образы собирает CI). Журналы не хранят токены: `redactTokenSegments` (`observability.ts`) пишет `:token` вместо 43-значного сегмента base64url в `path` журнала запросов API, а в nginx `map $request_uri $log_uri` подставляет то же в формат `main` access-лога (`deploy/nginx/nginx.conf`).

---

## 6. Архитектура очередей задач (BullMQ & Redis)

Для изоляции нагрузки и предотвращения утечек памяти Playwright задачи разделены по специализированным очередям с индивидуальными лимитами конкурентности. Имена очередей — `QUEUE_NAMES` в `@revamp/shared-types` (REV-48); `queues/queue.constants.ts` API и воркеров реэкспортирует их.

```mermaid
graph LR
    subgraph Producers
        API_Disc[POST /discovery]
        API_Import[POST /discovery/:jobId/import]
        API_Post[POST /leads, POST /audits/trigger]
        API_Gen[POST /mvp/generate]
        API_Approve[POST /outreach/:id/approve]
    end

    subgraph Redis_Queues [Redis / BullMQ Queues]
        Q_Disc[(discovery-queue)]
        Q_Audit[(audit-queue)]
        Q_AI[(ai-gen-queue)]
        Q_Deploy[(deploy-queue)]
        Q_Mail[(email-queue)]
        Q_Test[(email-test-queue)]
        Q_Page[(mvp-page-queue)]
        Q_Lot[(lot-reservation-queue)]
        Q_Owner[(owner-preview-queue)]
    end

    subgraph Workers_Pool [Node.js Workers]
        W0[Discovery Worker<br/>Concurrency: 1]
        W1[Audit Worker<br/>Concurrency: 2]
        W2[AI Worker<br/>Concurrency: 5]
        W3[Deploy Worker<br/>Concurrency: 5]
        W4[Email Dispatcher<br/>Concurrency: 1, 1 письмо / 180 с]
        W5[Email Test Sender<br/>Concurrency: 1, без лимита]
        W6[MVP Page Worker<br/>Concurrency: 1]
        W7[Lot Reservation Worker]
        W8[Owner Preview Worker<br/>Concurrency: AI_CONCURRENCY]
    end

    API_Disc --> Q_Disc --> W0
    W0 -.->|Кандидаты в результате задачи| API_Import
    API_Import --> Q_Audit
    API_Post --> Q_Audit
    Q_Audit --> W1
    W1 -->|Авто-цепочка| Q_AI
    API_Gen --> Q_AI
    Q_AI --> W2
    W2 --> Q_Deploy
    Q_Deploy --> W3
    W3 -.->|NEEDS_APPROVAL| HITL[Human In The Loop Approval]
    HITL --> API_Approve
    API_Approve --> Q_Mail
    Q_Mail --> W4
    HITL -->|Тест себе| Q_Test --> W5
    HITL -->|Изменение, цвета и шрифты, восстановление| Q_Page --> W6
    API_Reserve[POST /lots/:id/reserve] --> Q_Lot --> W7
    API_Confirm[POST /public/confirm, preview/retry] --> Q_Owner --> W8
```

### Настройки воркеров:

Опции задач по умолчанию (попытки, откат, сколько хранить завершённых и упавших) у каждой очереди заданы один раз — `QUEUE_JOB_OPTIONS` в `@revamp/shared-types` (REV-70); API и воркеры объявляют `Queue` только с ними, потому что BullMQ берёт опции того экземпляра `Queue`, который ставит задачу. Ретраи `verify-purchase` и `partial-refund`, которые ставят и API, и подмёты воркеров, — `JOB_RETRY_OPTIONS` там же.

1. **`discovery-queue` Worker:**
   * Concurrency: `1` (правила добросовестного использования Nominatim/Overpass).
   * Ретраи: 2 попытки с экспоненциальным откатом от 10 с; ошибки конфигурации завершаются `UnrecoverableError` без повтора.
2. **`audit-queue` Worker:**
   * Concurrency: `2` (Playwright ресурсоемок).
   * Sandbox: каждый запуск в отдельном контексте браузера, таймаут навигации 25 с, перезапуск браузера каждые 20 задач.
   * Ретраи: 3 попытки, экспоненциальный откат от 3 с. Постоянные ошибки навигации (`ERR_NAME_NOT_RESOLVED`, `ERR_CERT_*`, `ERR_INVALID_URL`) завершаются `UnrecoverableError` без повтора. После последней попытки лид переходит из `AUDITING` в `AUDIT_FAILED` с причиной в `auditError` (`audit-failure.ts`, REV-44). Лиды, застрявшие до исправления, переводятся скриптом `backfill:stuck-audits`.
   * Вторая задача очереди — `platform-audit` (REV-232, `AUDIT_JOB_NAMES.PLATFORM`; лидовая остаётся `audit-website`): данные `{ auditId, businessId, url, niche }`, без `tenantId` (единственная такая задача: пишет только общий `Audit` и события `token_usage` без студии), `jobId` = `platform-audit-<auditId>`. Тот же обработчик измерения и те же ретраи; `FAILED` пишется только после последней попытки. Лид не двигается, задача в `ai-gen-queue` не ставится.
   * По завершении ставит задачу в `ai-gen-queue`. При старте воркеров лиды, застрявшие в `AUDITED` с завершенным аудитом, ставятся в очередь повторно (`recoverStalledAuditedLeads`, `apps/workers/src/services/stalled-lead-recovery.ts`): только лиды со студией (`tenantId`) и без тега `demo-seed` (фильтр `stalledAuditedLeadFilter` из `@revamp/db`, REV-204), чтобы засеянная база не запускала платные вызовы модели. Generate MVP вручную на демо-лиде по-прежнему работает.
3. **`ai-gen-queue` Worker:**
   * Concurrency: `5`. Ретраи: 3 попытки, экспоненциальный откат от 5 с; внутри задачи — генератор страницы (Агент 2 в `AGENTS.md`): до 2 обращений к модели (температура 0.7, затем 0.3 с причинами отклонения). `not_configured` и `invalid_page` — `MvpPageUnavailableError` (`UnrecoverableError`), без ретраев; `call_failed` повторяется ретраями задачи. Запасной страницы нет.
   * Принятая страница, тема и флаги фактов передаются в `deploy-queue` (`IDeployJobData.page`).
   * Payload несет `forceRegenerate`, `forceRedesign` (REV-124), `previousStatus` и выбор оператора (`provider`, `model`).
   * **Сложные сайты (REV-124):** после захвата `GENERATING` и до обращения к модели воркер вызывает `decideOffer` (класс `Audit.siteComplexity`, `forceRedesign`, текущий `Lead.offer.kind`). `standards`: `buildStandardsOffer` (`standards-offer.ts`) собирает предложение кодом, лид атомарно переходит `GENERATING → NEEDS_APPROVAL` с `Lead.offer`; модель, `MvpProject` и `deploy-queue` не используются. `redesign`: обычный путь, `Lead.offer` (`kind: redesign`) передаётся в `IDeployJobData.offer` и пишется деплоем вместе с `NEEDS_APPROVAL`, поэтому сбой не стирает прежнее предложение.
4. **`deploy-queue` Worker:**
   * Concurrency: `5`. Ретраи: 3 попытки, экспоненциальный откат от 5 с.
   * Публикация страницы модели (`publishFinishedPage`): `finishMvpPage`, выгрузка `index.html` и версии в `revamp-demos`, стандарты, скорость, проверка полноты, баннер «До/После», `Lead.status = NEEDS_APPROVAL`. Задача без страницы отклоняется `UnrecoverableError` (REV-141).
   * Обработчик `failed` (общий с AI-воркером, `generation-failure.ts`) после последнего ретрая — или сразу при `UnrecoverableError` — возвращает лид из `GENERATING` и пишет `generationError`, а если страницу не дала модель, еще `generationFailure` (`MVP_PAGE_UNAVAILABLE`).
5. **`email-queue` Worker:**
   * Throttling: строго 1 письмо в 3 минуты (BullMQ limiter `max: 1, duration: 180000`).
   * Jitter: случайная задержка 15–45 секунд, рассчитываемая API при постановке задачи.
   * Отправитель (US18, REV-221): `Organization.sender` студии лида, прочитанный в момент отправки (смена отправителя после одобрения применяется). `From` — `"<имя>" <адрес>` студии; `EmailCampaign.senderEmail` и `senderName` записывают отправителя, от которого письмо собрано. Без отправителя одобрить аутрич нельзя (`409 SENDER_NOT_CONFIGURED`); задача студии, у которой отправителя нет (поставленная до REV-221), возвращает лид на проверку (`revertOutreachApproval`).
   * Право на контакт (US3, REV-226): после проверки «уже `DELIVERED`» и отправителя и до MX воркер снова ищет действующее право студии задачи на бизнес лида (`findActiveContactRight`, `requiresContactRight('SENT')`). Нет права (истекло, закончено отказом или у лида нет `businessId`) — ничего не захватывается и не записывается, лид возвращается в `NEEDS_APPROVAL` с `Lead.outreachError` (`CONTACT_RIGHT_EXPIRED`, причина для оператора), кампания — в `NEEDS_APPROVAL`. Кампания, уже записанная как `DELIVERED`, всё равно завершает лид как `SENT`: письмо записано, пока право действовало.
   * Отказавшийся адрес (US4, REV-227): после проверки права и до MX воркер проверяет хэш адреса получателя (`isAddressSuppressed`, под любым бизнесом); в списке — лид возвращается на проверку с `outreachError.code CONTACT_OPTED_OUT`, ничего не отправляется. Лиды отказавшегося бизнеса уже `UNSUBSCRIBED`, их задачи останавливает HITL-гейт.
   * Доставка имитируется (REV-221, письменное исключение из правила REV-45): итоговое письмо (`renderOutreachMessage` из `@revamp/shared-types`: заголовки `List-Unsubscribe`, футер отписки, пиксель открытий) сохраняется в `EmailCampaign.outbox` с `deliveryMode: 'SIMULATED'`, наружу ничего не уходит. Дашборд всегда подписывает такое письмо «Simulated – not delivered» и показывает его во фрейме с пустым `sandbox` и CSP, который ничего не загружает, поэтому просмотр не считается открытием или кликом.
   * Содержимое: `bodyHtml` и `bodyPlainText` кампании отправляются как HTML- и текстовая части письма без изменений. Оба заполняются при одобрении из того же черновика, что видел оператор, поэтому реальное письмо совпадает с тестовым (REV-72).
   * Не больше одного письма на одобрение (REV-61). Перед отправкой воркер атомарно захватывает кампанию (`SCHEDULED`/`APPROVED` → `SENDING`, `findOneAndUpdate` с фильтром статуса). Сразу после сборки письма кампания получает `DELIVERED`, `sentAt`, `deliveryMode` и `outbox` одной записью, затем лид — `SENT`. Ретрай пропускает кампанию в `SENDING` (письмо могло уже уйти) и для кампании в `DELIVERED` только дописывает `SENT` у лида, без повторной отправки.
   * Только одобренный текст (REV-61): без кампании или с пустыми темой/телом задача падает с `UnrecoverableError` без ретраев и ничего не отправляет. Текста по умолчанию нет.
6. **`email-test-queue` Worker (REV-60):**
   * Тестовая отправка черновика оператору. Отдельная очередь, чтобы тест не ждал лимита аутрича и не задерживал его: concurrency `1`, без limiter, 1 попытка без ретраев (оператор ждёт ответа).
   * Письмо собирается так же, как у `email-queue`, от отправителя студии, но без HITL-гейта, MX-проверки и пикселя открытий (`trackOpens: false`); тема с префиксом `[Test]`. Ничего не доставляется и не сохраняется (REV-221); лид и `EmailCampaign` не читаются и не меняются. Ответ — `{ to, from, subject, simulated: true }`.
   * API ждёт результата через `QueueEvents` до 30 с. Без отправителя студии задача падает с `SENDER_NOT_CONFIGURED`, и API отвечает `409`.
7. **`mvp-page-queue` Worker (REV-139):**
   * Изменения опубликованной страницы модели: concurrency `1` (по одной задаче, чтобы версии не пересекались), 1 попытка без ретраев (оператор ждёт ответа), API ждёт результата через `QueueEvents` до 420 с (`change`) или 120 с (`controls`, `restore`).
   * `change` — генератор страницы в режиме `change` (Агент 2): текущая сырая страница и слова оператора, `checkMvpPage`, один повтор; `controls` — сохраняет цвета и шрифты оператора без модели; `restore` — проверяет сырую страницу версии по текущему аудиту (`unusable_version` → `409 MVP_VERSION_UNUSABLE`).
   * Публикация — тот же путь, что у деплоя (`publishFinishedPage`): `finishMvpPage`, выгрузка, стандарты, скорость, полнота, флаги, баннер; новая версия (`change`, `restore`) и `editedAt` пишутся одним обновлением, не больше `MVP_MAX_VERSIONS` версий.
   * Задача несет `deadline`: воркер начинает публикацию, только если до срока осталось больше `PUBLISH_MARGIN_MS` (90 с), иначе ничего не меняет (`expired`); лид, покинувший `NEEDS_APPROVAL` за время ответа модели, тоже не меняется.
8. **`lot-reservation-queue` Worker (REV-234):**
   * Данные `{ reservationId, tenantId }`; воркер отказывает задаче с чужим `tenantId` (`UnrecoverableError`, ничего не пишется). Одна задержанная задача на удержание, `jobId` = `reservation-expiry-<id>`, ставит её API на время удержания (10 минут).
   * Задача истечения: `expireLotReservation` (`PENDING` → `EXPIRED` и лот `RESERVED` → `OPEN` одной транзакцией), затем отмена PaymentIntent, только если это выполнение истекло удержание. Повтор или задача после оплаты ничего не пишет и не отменяет; уже оплаченный PaymentIntent остаётся вебхуку, который его вернёт. Без ключей Stripe удержание всё равно истекает, воркер лишь пишет в лог, что платёж не отменён.
   * Повторная проверка сайта (REV-235, задача `verify-purchase` на той же очереди): `jobId` = `verify-<reservationId>`, 4 попытки, экспоненциальная задержка от 60 с (около 1, 2 и 4 минут между попытками); ставит её вебхук (`payment_intent.succeeded`) или подмёт. Воркер проверяет `tenantId`, не `PAID`-удержание не меняет (идемпотентно), затем один раз загружает главную страницу и читает признаки возраста из HTML (без браузера и без модели). Действителен → выдача права (`completeLotPurchase` из `PAID`); недействителен → `markReservationInvalid` и возврат; сбой самой проверки на последней попытке → возврат `verification_failed` и лот снова `OPEN`.
   * Подмёт: `upsertJobScheduler` с постоянным id `lot-reservation-sweep` создаёт одну повторяющуюся задачу `sweep` каждые 60 с, она истекает просроченные `PENDING` теми же функциями (без студии), поэтому удержание, потерянное при сбое постановки или трёх неудачных попытках, истекает не позже чем через минуту. Перед добавлением задачи с тем же id старая неудачная или завершённая удаляется (BullMQ игнорирует добавление с существующим id). Подмёт идёт и при старте воркера: просроченные удержания истекают, остальным ставится истечение заново. Каждые 60 с работают три подмёта, у каждого свой `try/catch`, поэтому сбой одного не останавливает остальные: (а) просроченные `PENDING` истекают, (б) `PAID`-удержания, у которых пропала задача `verify-purchase`, ставятся в очередь заново (считаются только реально добавленные задачи), (в) `REFUNDING`-удержания без записи `REFUND_CREATED` получают возврат повторно (возврат, уже принятый Stripe, только записывается).
   * Частичный возврат (REV-258, задача `partial-refund` на той же очереди): данные `{ tenantId, rightRefundId }`, `jobId` = `partial-refund-<rightRefundId>`, 5 попыток, экспоненциальная задержка от 30 с (старая завершённая или неудачная задача с тем же id удаляется перед добавлением; живая не дублируется). Воркер: нет записи — `missing`; чужой `tenantId` — `UnrecoverableError`, ничего не пишется; не `PENDING` — `noop` (повтор после `CREATED` Stripe не вызывает); нет ключа Stripe — запись остаётся `PENDING`; нет `paymentIntentId` — `FAILED` (`no_payment`); иначе `refunds.list` по PaymentIntent и усыновление возврата с `metadata.rightRefundId`, либо `refunds.create` (сумма записи, `metadata { rightRefundId, rightId }`, ключ `partial-refund-<rightId>`); `markRightRefundCreated`, а если Stripe сразу ответил `succeeded` или `failed` / `canceled`, ещё и соответствующий переход. Любые вызовы идут после коммита, не внутри транзакции.
   * К трём подмётам добавлены ещё два, каждый со своим `try/catch` (REV-258): (г) `RightRefund` в `PENDING` и не тронутый более двух минут (постановка API не удалась или задача исчерпала попытки) ставится в очередь заново (`sweepPendingPartialRefunds`, считаются только реально добавленные задачи); (д) `RightRefund` в `CREATED` дольше часа (вебхук `refund.updated` не пришёл) сверяется со Stripe через `refunds.retrieve` и закрывается теми же функциями перехода, что и вебхук (`sweepCreatedPartialRefunds`), поэтому они не могут выиграть оба. Результат подмёта содержит `partialRefundsQueued` и `partialRefundsChecked`. Без `STRIPE_SECRET_KEY` воркеры при старте пишут в лог, что частичные возвраты невозможны.

9. **`platform-scan` на `discovery-queue` (REV-237):**
   * Задача `platform-scan` (`PLATFORM_SCAN_JOB_NAME`, данные `{ scanId }`, без `tenantId`, `jobId` = `scan-<scanId>`) ставится API и обрабатывается воркером поиска по имени (`processPlatformScan`); отдельной очереди и воркера нет, конкурентность общая с поиском студий (известное ограничение). Состояние задачи никому не показывает `GET /discovery/:jobId`.
   * Воркер берёт сканирование `QUEUED` → `RUNNING` (повторная попытка берёт и `RUNNING`; задача, чьё сканирование уже не ждёт, ничего не делает), запускает `runDiscovery` без студии, оставляет кандидатов `new` с предоценкой `good` / `maybe`, не больше `SCAN_MAX_BUSINESSES`, и завершает сканирование со счётчиками. Сбой переводит сканирование в `FAILED` только на последней попытке, постоянная ошибка поиска — сразу; обработчик `failed` также закрывает сканирование зависшей или исчерпавшей попытки задачи.
   * На каждый пригодный бизнес ставится одна задача `platform-audit` с `scanId` (одна попытка, значит не больше одного вызова Vision на бизнес); бизнес с `COMPLETED`-аудитом получает лот сразу. После `COMPLETED` аудита `createScanLot` делает цену (`priceFromAudit`), лот и открывает его в ближайший слот (`releaseAt`). Бизнес, которому лот не сделать, и аудит, провалившийся на последней попытке, прибавляются к `skipped`, не роняя задачу.
   * Устаревшее сканирование (`QUEUED` / `RUNNING` дольше `SCAN_STALE_MINUTES`) закрывается как `FAILED` при следующем запросе той же области.

10. **`owner-preview-queue` Worker (REV-256):**
   * Две задачи: `owner-preview` (данные `{ ownerRequestId }`, без `tenantId`, `jobId` = `owner-preview-<id>`, `attempts: 1`) и повторяющаяся `owner-preview-sweep` (раз в час и при старте). Задача пишет только `OwnerRequest` и файлы этой заявки, никогда лид, проект MVP или кампанию. Любой провал записывается в `preview.error`, повторяет владелец: так счётчик суточного лимита честен. Воркер работает с `maxStalledCount: 0`: зависшую задачу обработчик `failed` переводит в `FAILED` (`stalled`), BullMQ не запускает её заново; задача, заставшая прототип в `GENERATING`, сама закрывает его как `stalled`.
   * Порядок: пропустить задачу, если заявки нет, она не `CONFIRMED`/`CONSENTED`, истекла или прототип не `QUEUED`/`WAITING`; аудит и бизнес заявки (нет — `FAILED`, `audit_missing`); **сложный сайт** (REV-302): при `COMPLEX` предложение по стандартам записывается как `READY` (`finishOwnerStandardsOffer`, тот же атомарный фильтр), без модели, слота и файла, и задача завершается; **повторное использование**: готовый прототип того же бизнеса не старше `OWNER_REQUEST_REPEAT_DAYS` копируется в хранилище под ключ новой заявки (без вызова модели и без слота лимита; ошибка копирования ведёт к обычной генерации); **суточный лимит** (`OWNER_PREVIEW_DAILY_LIMIT`, 20, в продакшене 5): счётчик Redis `owner-preview:day:<дата UTC>` (`INCR`, при превышении `DECR`), на лимите прототип `WAITING` с `waitingUntil`, задача переносится на ближайшие 00:00 UTC (`moveToDelayed` и `DelayedError`), модель не вызывается, заглушки нет; слот занимает каждый запуск, дошедший до модели, и неудачный тоже; захват (`GENERATING`, `attempts` + 1); бриф из аудита и бизнеса, контакты только проверенные аудитом, без трекера; `MvpPageGenerator.generate` (с `checkMvpPage`) без самопроверки и судьи полноты; `finishMvpPage`; выгрузка `owner-previews/<requestId>/<nonce>/index.html` в `revamp-demos`; запись `READY`. Если за время генерации заявка истекла, запись не проходит, и воркер удаляет только что загруженный файл.
   * Подмёт (`sweepOwnerPreviews`) переводит просроченные заявки в `EXPIRED` (иначе это происходит лишь при чтении ссылки) и удаляет их прототипы из хранилища (`DELETED`); неудавшееся удаление повторяется на следующем подмёте. При старте `recoverOwnerPreviews` ставит заново задачи для `QUEUED`/`WAITING` прототипов заявок `CONFIRMED` и `CONSENTED` и пропускает бизнес с лидом `demo-seed` (REV-204). Развёртывание: сначала воркеры, потом API.

1. **Изоляция сгенерированных MVP:**
   * Сгенерированный код размещается на отдельном домене (`*.revampdemo.com`), изолированном от основного приложения.
   * Строгая политика `Content-Security-Policy` (CSP): запрет `unsafe-eval`, ограничение подключения сторонних скриптов, песочница для `<iframe>` в дашборде (`sandbox="allow-scripts allow-same-origin"`).
2. **Защита от Abuse & Спам-блокировок:**
   * Краулер не ходит во внутреннюю сеть (REV-260). Каждый контекст браузера аудита открывается только через `createContext` с собственным прокси-стражем (`egress-guard.ts`, `127.0.0.1`, `bypass: '<-loopback>'`): страж сам разрешает имя, отклоняет хост, если нет адреса или хоть один адрес закрыт (`isBlockedAddress` из `@revamp/validation`, тот же список, что у проверки владельца в API: loopback, RFC 1918, link-local с 169.254.169.254, CGNAT, ULA, multicast, unspecified и их IPv4-mapped формы, NAT64, 6to4), и соединяется именно с проверенным адресом, поэтому смена DNS не помогает. Так проверяются навигации, каждый шаг редиректа, подресурсы, воркеры и WebSocket; WebRTC ограничен проксируемым UDP. Отказ на главном документе, шаге редиректа или клиентском редиректе завершает аудит постоянной ошибкой `BLOCKED_ADDRESS: …` (без ретраев, лид — `AUDIT_FAILED`); закрытый подресурс просто не загружается. Пропуск без проверки есть только у нашего хранилища (`S3_PUBLIC_URL` или `S3_ENDPOINT`) и только для замера скорости опубликованного MVP и снимков HTML MVP; аудит чужого сайта его не получает, выключателя нет.
   * Blacklist доменов: исключение правительственных сайтов, банков, крупных корпораций, сайтов с явным указанием `no-outreach`.
   * Репутация отправителя принадлежит студии: письма уходят с ее ящика и домена (US18). Мониторинг репутации домена студии (Postmaster Tools API) и обработка отказов — по ящику студии.
3. **Аутентификация и права доступа в Дашборде:**
   * JWT (HS256, 7 дней) в заголовке `Authorization: Bearer`; пароли хэшируются `scrypt` (REV-206). Refresh-токенов и cookie нет. Роль читается из базы на каждом запросе (REV-207): подписанный в токене claim `role` игнорируется.
   * RBAC (Role-Based Access Control):
     - `Admin`: подключение почтового ящика студии (Gmail OAuth или SMTP, US18), API-ключей, управление пользователями.
     - `Operator / Reviewer`: просмотр лидов, правка писем, ручной аппрув отправки.
     - `Viewer`: просмотр аналитики без права отправки.
   * *Статус:* вход, организации, роли `owner`, `operator`, `viewer` и приглашения реализованы (REV-206, REV-207): `viewer` читает, `operator` меняет данные, `owner` ещё управляет командой. Изоляция данных студий — REV-209.
4. **Внешние источники данных и LLM (REV-26…REV-37):**
   * **Discovery:** запросы к Nominatim/Overpass идут с идентифицирующим `User-Agent` и конкурентностью 1; Google Maps не парсится, используется только официальный Places API. Импорт берет данные кандидатов только из сохраненного результата задачи, а не из тела запроса, поэтому клиент не может подменить сайт или контакты.
   * **Геолокация оператора:** обратное геокодирование проксируется через API и ограничено уровнем города, чтобы не возвращать улицу оператора.
   * **Локальный Claude Code CLI:** запуск в одноходовом headless-режиме без инструментов, MCP-серверов и пользовательских/проектных настроек, во временной рабочей папке (чтобы CLI не подхватил `CLAUDE.md`/`AGENTS.md` репозитория), с таймаутом `CLAUDE_CLI_TIMEOUT_MS`.
   * **Провайдеры LLM:** выбор оператора не переключает задачу на другой платный провайдер при сбое; у страницы MVP запасного варианта нет (`call_failed`), у критики — шаблон, который не оценивается (REV-101). Без настроенного провайдера генерация и Vision-критика завершаются ошибкой (REV-45).
   * **Grounding:** LLM никогда не выводит телефоны, e-mail и адреса; проверка полноты помечает выдуманные контакты как `unsourced`, а одобрение лида с критическими проблемами требует дополнительного подтверждения оператора.
5. **Доступ к базе данных (REV-198):**
   * Локальная MongoDB работает с контролем доступа как одноузловой replica set `rs0` (keyFile создается внутри тома `mongo_config` и не покидает его). Приложение никогда не подключается суперпользователем.
   * Пользователи (в базе `admin`, роли на `revamp`): `revamp_app` (`readWrite`; API, воркеры, миграции и backfill-скрипты), `revamp_read` (`read`; просмотр и отчеты), `revamp_admin` (`dbAdmin`, `userAdmin`; обслуживание индексов и пользователей), `revamp_root` (`root`; только для создания остальных). `readWrite` позволяет Mongoose строить индексы, но не дает `dropDatabase`, `createUser` и `grantRole`; встроенная роль выбрана вместо собственной, чтобы не перечислять вручную каждое действие приложения.
   * `npm run setup` / `npm run dev` / `npm run docker:up` генерируют пароли в `.env` (существующие значения сохраняются), переводят старый `MONGODB_URI` на `revamp_app` и запускают `scripts/mongo/ensure-ready.js` в контейнере: инициализация `rs0` (через localhost exception на томе без пользователей) и создание или обновление пользователей. Пароли передаются через переменные окружения, не через аргументы команды. Существующий том обновляется на месте без потери данных.
   * `npm run db:check-roles` входит под каждым пользователем и проверяет права на работающей базе (опасные права читаются из привилегий пользователя, а не пробуются).
   * URI MongoDB пишется в логи только через `redactMongoUri` (`@revamp/db`): пароль заменяется на `***`.
   * **Продакшен (Atlas):** те же роли на базе из производственного `MONGODB_URI` (`revamp_prod`): `revamp_app` `readWrite`, `revamp_read` `read`, `revamp_admin` `dbAdmin` (роли `userAdmin` и root-пользователя в Atlas нет, пользователями управляет Atlas). Секрет `MONGODB_URI` окружения `production` указывает на `revamp_app`, никогда не на администратора Atlas.

---

## 8. Дорожная карта разработки (Implementation Roadmap)

```mermaid
gantt
    title Этапы реализации SaaS Revamp
    dateFormat  YYYY-MM-DD
    section Фаза 1: Ядро и Аудит
    Архитектура, Express, Mongo, Redis     :2026-10-01, 7d
    Playwright + Axe + Lighthouse воркер  :2026-10-08, 10d
    Снятие скриншотов и хранилище S3       :2026-10-18, 5d

    section Фаза 2: AI и Генерация MVP
    Brand Token Extractor (стили/лого)     :2026-10-23, 7d
    Библиотека Bento/Tailwind секций (заменено REV-135)       :2026-10-30, 8d
    Vision LLM интеграция & сборщик MVP    :2026-11-07, 10d

    section Фаза 3: React & MUI Дашборд
    Каркас MUI, DataGrid и Kanban          :2026-11-17, 10d
    Сплит-экран ревью (До/После) + HITL    :2026-11-27, 8d
    WYSIWYG редактор письма                :2026-12-05, 5d

    section Фаза 4: Аутрич и Аналитика
    BullMQ Email Dispatcher + Throttling   :2026-12-10, 7d
    Tracking Pixel & Beacon Analytics      :2026-12-17, 6d
    E2E Тестирование и запуск в прод       :2026-12-23, 8d
```

### Фаза 1: Фундамент и модуль аудита (Недели 1–3)
* Подготовка репозитория (Monorepo: `apps/api`, `apps/dashboard`, `packages/shared-types`).
* Настройка моделей MongoDB и базового Express API.
* Воркер аудита: Playwright + Lighthouse API + Axe-core, загрузка скриншотов в S3/MinIO.

### Фаза 2: Модуль генерации MVP (Недели 4–6)
* Парсинг CSS и извлечение палитры/логотипов.
* Шаблонизатор адаптивных лендингов на базе современных Tailwind-компонентов (исторический план; заменено REV-135 — страницу пишет модель).
* Интеграция Vision AI для оценки исходного сайта и генерации улучшенных формулировок.
* Хостинг демо-страниц и автоматическая генерация баннеров «До/После».

### Фаза 3: React + Material UI Дашборд (Недели 7–9)
* Полнофункциональный интерфейс: список лидов, фильтры, статусные пайплайны.
* Экран сравнения (Split-screen Comparison View) с живым предпросмотром MVP.
* Модальное окно оператора: HITL-подтверждение, правка текста и регенерация блоков.

### Фаза 4: Почтовый аутрич и трекинг (Недели 10–12)
* Очередь отправки писем с защитой доменов (BullMQ + Nodemailer / Resend). *Исторический план; с REV-221 доставка имитируется, а письмо идет от отправителя студии (US18).*
* Сервер отслеживания кликов, открытий и времени нахождения на демо-сайте.
* Экран аналитики конверсий и интеграционное тестирование всего цикла.

### Фаза 5: Развитие после релиза (REV-21 — REV-41)
После закрытия первоначальной дорожной карты (REV-1 — REV-20) работа продолжается отдельными тикетами в Linear по конвейеру «тикет → код → тесты → PR → merge». Состав и статусы — в [milestones.md](./milestones.md#6-развитие-после-релиза-rev-21--rev-41):
* Качество аудита: полностраничные скриншоты (REV-21), закрытие cookie-баннеров (REV-33).
* Качество MVP: контент исходного сайта вместо шаблонов (REV-23), язык исходного сайта (REV-25), лимиты полей (REV-34), проверка полноты кодом и LLM (REV-36, REV-37).
* Генерация: локальный Claude Code CLI (REV-30), перегенерация (REV-31), выбор провайдера и модели (REV-32).
* Лидогенерация: поиск бизнесов на картах (REV-26 — REV-29), фильтрация уже существующих лидов (REV-35, в работе).
* Дашборд: английский интерфейс (REV-22) и локализация en/ru/be/pl/lt (REV-24).
