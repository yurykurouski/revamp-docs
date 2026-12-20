# УСКОРЕННАЯ ДОРОЖНАЯ КАРТА: 4-НЕДЕЛЬНЫЙ СПРИНТ-ПЛАН (MILESTONES.MD)
## Проект: Revamp SaaS — Автоматизированный аудит сайтов и генерация MVP

---

## 1. Стратегия сжатия сроков (С 12 до 4 недель)

Чтобы запустить полнофункциональную работающую систему за **4 календарные недели (1 месяц)**, применяется стратегия **Lean Scoping & Accelerator Pattern**:

### Что мы СОХРАНЯЕМ (100% ключевой ценности):
1. Автоматический аудит: Playwright + Axe-core (WCAG 2.1 AA) + Lighthouse (LCP) + Vision LLM.
2. Брендовый MVP: извлечение цветов (K-Means), логотипа, контактов, сборка современного адаптивного Bento-лендинга на Tailwind CSS и хостинг на публичном URL (исторический план; с REV-135 страницу проектирует модель, Bento удален в REV-141).
3. React + Material UI Дашборд: воронка лидов, сплит-инспектор (До / После), инлайн-редактор и ручной аппрув (HITL).
4. Персонализированная отправка писем с превью-сравнением и ссылкой на демо.
5. Базовая аналитика: трекинг открытия писем и времени нахождения на демо-сайте.

### За счет чего сокращаем сроки (Scope Pruning):
* **Отказ от сложного RBAC/Multi-tenancy:** На старте используется Single-Tenant режим (один пароль администратора / API-ключ в `.env`). Экономия: **~1.5 недели**. *Пересмотрено (REV-169): концепция стала многоарендной, вход и организации появились в REV-206, роли и приглашения, разделение `Business` / `Lead` и изоляция данных идут в REV-207…REV-210.*
* **Единый универсальный Bento-шаблон** (исторический план; заменен REV-135): Вместо верстки 10 шаблонов под разные ниши создается **1 модульный, ультрасовременный Bento-каркас**, который идеально адаптируется под любые услуги (стоматология, автосервис, юристы, клиники) за счет смены палитры, иконок и текстов. Экономия: **~2 недели**.
* **Использование Resend / SendGrid API:** Вместо сложной самописной инфраструктуры ротации SMTP-серверов и прогрева IP на старте подключается готовый провайдер с простым BullMQ-троттлингом. Экономия: **~1.5 недели**. *Пересмотрено (US18, REV-221): платформа не отправляет письма от своего имени. Каждая студия задает своего отправителя, а доставка в дипломной сборке имитируется: письмо собирается и сохраняется в outbox кампании с пометкой «Simulated – not delivered». Подключение реального ящика студии (Gmail OAuth или SMTP) — будущая работа; своих SMTP-серверов и прогрева IP нет.*
* **Монолитный монорепозиторий:** Бэкенд API и воркеры запускаются в рамках единой кодовой базы TypeScript, разделяя общие модули без сложного сетевого оверхеда. Экономия: **~1 неделя**.

---

## 2. Граф 4-недельного спринта

```mermaid
flowchart LR
    W1["Неделя 1<br/><b>Ядро аудита & AI</b><br/>Playwright + Axe + Vision LLM"] --> W2["Неделя 2<br/><b>Генератор MVP & Деплой</b><br/>K-Means + Tailwind Bento + S3/R2<br/>(Bento заменен REV-135)"]
    W2 --> W3["Неделя 3<br/><b>React + MUI Дашборд</b><br/>Side-by-Side + HITL Gate"]
    W3 --> W4["Неделя 4<br/><b>Аутрич, Телеметрия & Релиз</b><br/>Email Engine + Трекинг + Прод"]

    style W1 fill:#dbeafe,stroke:#1d4ed8,stroke-width:2px
    style W2 fill:#ede9fe,stroke:#6d28d9,stroke-width:2px
    style W3 fill:#dcfce7,stroke:#15803d,stroke-width:2px
    style W4 fill:#fef3c7,stroke:#b45309,stroke-width:2px
```

---

## 3. Детальный понедельный план (Спринты 1–4)

---

### НЕДЕЛЯ 1: Инфраструктура, краулер и ядро аудита (Дни 1–7)
* **Цель недели:** Подать на вход URL $\rightarrow$ через 40 секунд получить в базе данных полный отчет со скриншотами, замерами LCP, нарушениями a11y и оценкой от Vision LLM.

#### План по дням:
* **День 1–2 (Базовая среда):**
  - Инициализация структуры репозитория (Express.js + TypeScript, React + Vite + MUI).
  - Docker Compose: MongoDB + Redis + MinIO/S3 (локальное хранилище ассетов).
  - Базовые модели Mongoose: `Lead`, `Audit`. Настройка очереди BullMQ `audit-queue`.
* **День 3–4 (Краулер и скриншоты):**
  - Воркер на Playwright: снятие скриншотов Desktop ($1440\times900$) и Mobile ($375\times812$).
  - Сжатие в WebP и выгрузка в S3/MinIO.
  - Изоляция процессов: автозакрытие контекстов браузера, защита от утечек памяти.
* **День 5 (Axe-core & Lighthouse):**
  - Инжекция `@axe-core/puppeteer`: фиксация нарушений WCAG 2.1 AA (контрастность, теги `alt`, лейблы форм).
  - Lighthouse мобильный профиль: замер LCP, CLS, проверка SSL и мобильного Viewport.
    *REV-102: Lighthouse не запускается (research.md, ADR 11) — LCP и CLS снимаются в странице (`Audit.webVitals`); стандарты проверяют HTTPS, viewport, title, фавикон, Schema.org и OpenGraph; нарушения axe-core хранятся в аудите.*
    *REV-118: к стандартам добавлены мета-описание и один `h1` (баллы 20/20/10/10/10/10/10/10); MVP получает мета-описание, OpenGraph и `LocalBusiness` JSON-LD из проверенных данных и проверяется теми же правилами при каждой публикации (`MvpProject.standards`); дашборд показывает оригинал рядом с MVP.*
* **День 6–7 (Vision LLM & Скоринг):**
  - Интеграция Claude 3.5 Sonnet / GPT-4o: отправка мобильного скриншота, промпт на выявление 3 критических багов и 3 Quick Wins.
  - Валидация ответа через схему Zod.
  - Расчет итогового скоринга ($0–100$).
* **Результат недели (DoD):** API-запрос `POST /api/v1/leads` сохраняет в Mongo полный аудит с рабочими ссылками на скриншоты и оценками.

---

### НЕДЕЛЯ 2: Экстрактор айдентики, генератор MVP и песочница хостинга (Дни 8–14)
* **Цель недели:** На базе данных аудита автоматически синтезировать адаптивный брендовый лендинг и выложить его на публичный URL `preview.revamp.io/v/:slug`.

#### План по дням:
* **День 8–9 (Парсер бренда и фактуры):**
  - K-Means кластеризация CSS-стилей: расчет доминирующей палитры (`Primary`, `Secondary`, `Accent`).
  - Парсер логотипа/фавикона из DOM (с фолбэком на стильную типографическую монограмму).
  - Извлечение контактных данных (телефон, адрес, график) и списка услуг из оригинального сайта.
* **День 10–11 (Универсальный Bento-шаблон на Tailwind CSS; исторический план, заменен страницей модели в REV-135):**
  - Разработка чистого, отзывчивого HTML/Tailwind шаблона:
    1. *Header:* Логотип, телефон в 1 клик, кнопка записи.
    2. *Hero:* Усиленный оффер, форма быстрого захвата, бейджи доверия.
    3. *Bento Services:* 4–6 карточек услуг с Lucide-иконками (заменено REV-135).
    4. *Social Proof & Reviews:* Блок отзывов с картами.
    5. *Interactive Booking:* Интерактивная форма записи.
    6. *Footer:* Карта, контакты, часы работы.
* **День 12 (AI Copywriting Uplift):**
  - Промпт для переписывания сухих текстов сайта в сильные офферы.
  - **Strict Grounding:** сверка сгенерированного текста с спарсенным DOM (запрет выдумывать несуществующие услуги или менять телефоны).
* **День 13–14 (Сборка бандла, деплой и превью-баннер):**
  - Компиляция статического файла `index.html` (до 300 Кб).
  - Выгрузка в бакет Cloudflare R2 / S3.
  - Playwright делает автоматический скриншот нового сайта и генерирует промо-коллаж «До / После».
* **Результат недели (DoD):** Готовый работающий MVP-сайт доступен по публичной ссылке в браузере, содержит цвета и логотип оригинального бизнеса.

---

### НЕДЕЛЯ 3: React + Material UI Дашборд и HITL Approval Gate (Дни 15–21)
* **Цель недели:** Создать удобное рабочее место оператора: просмотр воронки, сплит-экран ревью сайта и ручной аппрув отправки за 20 секунд.

#### План по дням:
* **День 15–16 (Интерфейс воронки на MUI v6):**
  - Темизация Material UI (шрифт Inter, акцентная палитра, Dark/Light mode); в REV-49 переработана в стиле Hyperliquid (скругления 4–10 px, рамки 1px, мятный акцент).
  - Экран лидов: переключение между Kanban-доской (`Queued -> Needs Review -> Sent -> Viewed`) и таблицей `@mui/x-data-grid`.
  - Форма быстрого добавления нового сайта на аудит.
* **День 17–18 (Side-by-Side инспектор):**
  - Сплит-модалка ревью:
    - *Слева:* Скриншот оригинального сайта с подсветкой ошибок (LCP, контрастность).
    - *Справа:* Интерактивный `<iframe>` нового MVP с тулбаром смены брейкпоинтов: Mobile (375px), Tablet (768px), Desktop (100%).
* **День 19–21 (HITL Approval Gate):**
  - Color Picker: изменение основного цвета бренда в 1 клик с моментальным обновлением во фрейме.
  - Редактор черновика письма: предпросмотр темы и текста, инлайн-редактирование.
  - Кнопка «Одобрить и отправить» (`Cmd/Ctrl + Enter`) $\rightarrow$ переводит лид в `SCHEDULED`.
  - Кнопка «Отправить тестовое себе» на почту оператора: реально отправляет текущий черновик через настроенного провайдера или показывает ошибку (REV-60).
  - Одобренное письмо совпадает с превью: переменные подставлены, текст отправляется как экранированный HTML с переносами строк и как простой текст (REV-72).
  - Ссылка отписки из письма работает: страница подтверждения по `GET`, one-click `POST` переводит лид в `UNSUBSCRIBED`, дальнейший аутрич запрещен (REV-73).
* **Результат недели (DoD):** Оператор видит полный список лидов, открывает модалку, оценивает сплит-экран, при необходимости правит текст и утверждает отправку.

---

### НЕДЕЛЯ 4: Почтовый аутрич, трекинг активности и запуск (Дни 22–28)
* **Цель недели:** Доставка персонализированных писем, трекинг действий клиента на демо-сайте, финальное тестирование и развертывание на боевом сервере.

#### План по дням:
* **День 22–23 (Email Dispatcher с троттлингом):**
  - Интеграция Resend / SendGrid API через очередь BullMQ. *(Исторический план; с REV-221 — отправитель студии и имитация доставки, US18.)*
  - Троттлинг: отправка 1 письма в 3 минуты с рандомизированным джиттером (15–45 сек).
  - Проверка MX-записей домена получателя перед отправкой (отсечение несуществующих ящиков).
  - Ссылка отписки (`List-Unsubscribe`) в заголовках и футере.
* **День 24–25 (Телеметрия и трекинг):**
  - Невидимый GIF-пиксель $1\times1$ для отслеживания открытия письма (`/api/v1/track/open/:token.gif`).
  - Редирект-прокси для логирования кликов по ссылке на демо (`/api/v1/track/click/:token`).
  - Легковесный трекер `revamp-tracker.js` на странице демо: отправка времени нахождения (Dwell Time) через Beacon API и кликов по CTA.
  - Отображение статусов в реальном времени (`OPENED`, `CLICKED`, `ENGAGED`).
* **День 26–27 (Сквозное тестирование и устранение багов):**
  - E2E прогон 20 реальных сайтов малого бизнеса (стоматологии, автосервисы, юристы).
  - Проверка устойчивости воркеров к таймаутам и защите Cloudflare.
  - Оптимизация расхода токенов LLM (WebP сжатие до 1024px).
* **День 28 (Боевой деплой):**
  - Развертывание API и воркеров в Docker на VPS (Hetzner).
  - Подключение MongoDB Atlas и Redis.
  - Публикация дашборда на Cloudflare Pages / Vercel.
  - Финальный тестовый прогон.
* **Результат недели (DoD):** Полностью автономная, проверенная система работает в продакшене.

---

## 4. Сводный календарный график (Диаграмма Ганта)

```mermaid
gantt
    title Сжатый 4-недельный план реализации Revamp SaaS
    dateFormat  YYYY-MM-DD
    axisFormat  Д %d

    section Неделя 1: Аудит & AI
    Docker, Mongo, Express, Playwright   :active, w1_1, 2026-10-01, 4d
    Axe-core, Lighthouse, Vision LLM    :w1_2, after w1_1, 3d

    section Неделя 2: Генератор MVP
    K-Means палитра, Логотип, Контакты  :w2_1, after w1_2, 2d
    Bento-шаблон Tailwind, AI Копирайтинг (заменено REV-135):w2_2, after w2_1, 3d
    Сборка статики, Деплой R2, Скриншот :w2_3, after w2_2, 2d

    section Неделя 3: MUI Дашборд
    Kanban & Таблица лидов на MUI v6    :w3_1, after w2_3, 2d
    Side-by-Side инспектор              :w3_2, after w3_1, 2d
    HITL Approval Gate (Правка & Аппрув):w3_3, after w3_2, 3d

    section Неделя 4: Аутрич & Релиз
    Email Queue, Resend API, Троттлинг  :w4_1, after w3_3, 2d
    Пиксель, Трекинг Dwell Time         :w4_2, after w4_1, 2d
    E2E Тесты 20 сайтов, Деплой на VPS  :w4_3, after w4_2, 3d
```

---

## 5. Главные риски 4-недельного графика и их нейтрализация

| Риск срыва сроков | Вероятность | Как предотвращаем |
|---|:---:|---|
| **Застревание на верстке десятков разных шаблонов** | Высокая | (Исторический план; заменено REV-135.) Используем строго **1 универсальный Bento-каркас**, который кастомизируется исключительно за счет динамической палитры, иконок и текстов. |
| **Утечки памяти и нестабильность Playwright** | Средняя | Жесткий лимит параллелизма (`concurrency = 2`), принудительный `context.close()` и таймаут 25 сек на страницу. |
| **Сложности с настройкой почтовых серверов** | Высокая | Своих SMTP-серверов нет. С REV-221 доставка имитируется (письмо от отправителя студии сохраняется в outbox, US18), поэтому риск перенесен на будущее подключение ящика студии (Gmail OAuth или SMTP): лимит писем в сутки на ящик (у Gmail около 500 для личного аккаунта и около 2000 для Workspace), троттлинг очереди, отозванный токен как видимая ошибка. |
| **Затягивание верстки UI дашборда** | Средняя | Использование готовых компонентов Material UI (`@mui/x-data-grid`, Dialog, Chips) без изобретения кастомных дизайн-систем с нуля. |

## 6. Развитие после релиза (REV-21 — REV-301)

После закрытия 4-недельного плана (REV-1 — REV-20) проект развивается отдельными тикетами. Начиная с REV-25 каждый баг и каждая фича проходят обязательный конвейер из `AGENTS.md` кодового репозитория: **тикет в Linear → ветка `ymorpheus/rev-<n>-...` → тесты и гейты → PR → merge → закрытие тикета**. Таблица ниже дополнена в REV-197: статусы актуальны на 19.12.2026, все перечисленные задачи в `Done`. Первая таблица — задачи, записанные в первые недели после релиза (REV-21 — REV-259); дальше все остальные закрытые задачи, сгруппированные по областям.

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-21**](https://linear.app/revamp-proect/issue/REV-21) | Полностраничные скриншоты десктопа и мобайла и их просмотр в инспекторе | Аудит | ✅ Done |
| [**REV-22**](https://linear.app/revamp-proect/issue/REV-22) | Перевод продукта на английский (дашборд, MVP, промпты, баннеры, письма) | Продукт | ✅ Done |
| [**REV-23**](https://linear.app/revamp-proect/issue/REV-23) | MVP из собственного контента исходного сайта вместо шаблонов | MVP | ✅ Done |
| [**REV-24**](https://linear.app/revamp-proect/issue/REV-24) | Локализация дашборда (en, ru, be, pl, lt) | Дашборд | ✅ Done |
| [**REV-25**](https://linear.app/revamp-proect/issue/REV-25) | Генерация MVP на языке исходного сайта | MVP | ✅ Done |
| [**REV-26**](https://linear.app/revamp-proect/issue/REV-26) | Поиск локальных бизнесов на картах (OSM, Google Places) | Discovery | ✅ Done |
| [**REV-27**](https://linear.app/revamp-proect/issue/REV-27) | Интерфейс поиска бизнесов в дашборде | Discovery | ✅ Done |
| [**REV-28**](https://linear.app/revamp-proect/issue/REV-28) | Автоопределение местоположения оператора в форме поиска | Discovery | ✅ Done |
| [**REV-29**](https://linear.app/revamp-proect/issue/REV-29) | Ревью найденных бизнесов перед импортом в лиды | Discovery | ✅ Done |
| [**REV-30**](https://linear.app/revamp-proect/issue/REV-30) | Генерация текстов MVP через локальный Claude Code CLI | MVP / LLM | ✅ Done |
| [**REV-31**](https://linear.app/revamp-proect/issue/REV-31) | Перегенерация MVP для лида из дашборда | MVP | ✅ Done |
| [**REV-32**](https://linear.app/revamp-proect/issue/REV-32) | Выбор LLM-провайдера и модели для генерации MVP | MVP / LLM | ✅ Done |
| [**REV-33**](https://linear.app/revamp-proect/issue/REV-33) | Закрытие cookie-баннеров перед скриншотами аудита | Аудит | ✅ Done |
| [**REV-34**](https://linear.app/revamp-proect/issue/REV-34) | Fallback при слишком длинном поле в ответе LLM | MVP / LLM | ✅ Done |
| [**REV-35**](https://linear.app/revamp-proect/issue/REV-35) | Не предлагать при поиске бизнесы, которые уже есть в лидах | Discovery | ✅ Done |
| [**REV-36**](https://linear.app/revamp-proect/issue/REV-36) | Проверка MVP на потерю ключевых данных исходного сайта | MVP | ✅ Done |
| [**REV-37**](https://linear.app/revamp-proect/issue/REV-37) | Сравнение MVP с исходным сайтом через LLM с проверкой цитат кодом | MVP / LLM | ✅ Done |
| [**REV-38**](https://linear.app/revamp-proect/issue/REV-38) | Оценка сложности сайта на аудите и приоритет одностраничных сайтов-визиток | Аудит | ✅ Done |
| [**REV-39**](https://linear.app/revamp-proect/issue/REV-39) | Удалить неработающие пункты навигации в сайдбаре дашборда | Дашборд | ✅ Done |
| [**REV-40**](https://linear.app/revamp-proect/issue/REV-40) | Индикатор прогресса поиска бизнесов в фоне | Discovery | ✅ Done |
| [**REV-41**](https://linear.app/revamp-proect/issue/REV-41) | Уведомление о завершении поиска бизнесов в фоне с открытием результатов по клику | Discovery | ✅ Done |
| [**REV-44**](https://linear.app/revamp-proect/issue/REV-44) | Лиды застревают в `AUDITING` после неудачного аудита | Аудит | ✅ Done |
| [**REV-45**](https://linear.app/revamp-proect/issue/REV-45) | Убрать mock-данные и mock-провайдеры из рабочего кода: ошибки и пустые состояния вместо выдуманных данных | Платформа | ✅ Done |
| [**REV-46**](https://linear.app/revamp-proect/issue/REV-46) | Сворачиваемое боковое меню дашборда (в свернутом виде — только иконки) | Дашборд | ✅ Done |
| [**REV-51**](https://linear.app/revamp-proect/issue/REV-51) | Vision-критика дизайна через локальный Claude Code CLI | Аудит / LLM | ✅ Done |
| [**REV-52**](https://linear.app/revamp-proect/issue/REV-52) | Трекер MVP загружается с API, а не с хоста хранилища; CORS для `/track/*` | Телеметрия | ✅ Done |
| [**REV-53**](https://linear.app/revamp-proect/issue/REV-53) | Анимированный ИИ-оверлей на превью MVP во время перегенерации | Дашборд | ✅ Done |
| [**REV-56**](https://linear.app/revamp-proect/issue/REV-56) | MVP объявляет собственную иконку (логотип или монограмма как data URI), без запроса `/favicon.ico` к хранилищу (403) | MVP | ✅ Done |
| [**REV-55**](https://linear.app/revamp-proect/issue/REV-55) | MVP строится по текущему завершенному аудиту лида, а не по устаревшему | MVP | ✅ Done |
| [**REV-48**](https://linear.app/revamp-proect/issue/REV-48) | Архитектурный обзор монорепозитория ([`architecture-review.md`](./architecture-review.md)); общие модели Mongoose в `@revamp/db`; тикеты REV-59…REV-70 по находкам | Платформа | ✅ Done |
| [**REV-49**](https://linear.app/revamp-proect/issue/REV-49) | Редизайн дашборда в стиле Hyperliquid: токены темы для тёмного/светлого режима, плоские компактные компоненты, контраст WCAG AA | Дашборд | ✅ Done |
| [**REV-59**](https://linear.app/revamp-proect/issue/REV-59) | Одобрение и отклонение аутрича проверяют статус лида (`409 LEAD_NOT_AWAITING_APPROVAL` / `LEAD_NOT_REJECTABLE`, атомарная смена статуса) | HITL | ✅ Done |
| [**REV-72**](https://linear.app/revamp-proect/issue/REV-72) | Одобренное письмо отправляется так, как его показывает превью: без `{{переменных}}`, экранированный HTML с переносами строк и текстовая часть; общий `draftToHtml` с тестовой отправкой | HITL | ✅ Done |
| [**REV-73**](https://linear.app/revamp-proect/issue/REV-73) | One-click отписка `GET`/`POST /track/unsubscribe/:token`: подтверждение по `GET`, отписка по `POST` (RFC 8058), лид и кампания → `UNSUBSCRIBED`, `404` для неизвестного токена | Аутрич | ✅ Done |
| [**REV-61**](https://linear.app/revamp-proect/issue/REV-61) | Отправка аутрича не больше одного раза на одобрение (захват кампании `SCHEDULED` → `SENDING`, ретраи без повторной отправки) и только с одобренным текстом: без текста по умолчанию, `subject` и `body` обязательны при одобрении | Аутрич | ✅ Done |
| [**REV-62**](https://linear.app/revamp-proect/issue/REV-62) | Единый конечный автомат статусов лида: `LEAD_TRANSITIONS` + `canTransition` в `@revamp/validation`, все записи статуса атомарно проверяют таблицу; удалены недостижимые статусы (`SENT` вместо `DISPATCHED`), миграция `migrate:lead-statuses`, Kanban и чипы из общего списка | Платформа | ✅ Done |
| [**REV-63**](https://linear.app/revamp-proect/issue/REV-63) | Единый формат ошибок API `{ success: false, error: { code, message, details? } }`: `AppError(statusCode, code, message)`, коды `API_ERROR_CODES` в `@revamp/shared-types`, ответ формирует только `errorHandler`; дашборд читает `error.code` / `error.message` (`ApiError`) | Платформа | ✅ Done |
| [**REV-77**](https://linear.app/revamp-proect/issue/REV-77) | Ревью лида в три шага (Аудит, Прототип, Письмо) на странице `/leads/:id` вместо полноэкранного инспектора: панель действий с «Далее» / «Одобрить и отправить» и «Отклонить» на каждом шаге, одобрение только на шаге письма, правки письма сохраняются между шагами | Дашборд | ✅ Done |
| [**REV-79**](https://linear.app/revamp-proect/issue/REV-79) | Главный экран — очередь ревью: вкладки групп «Ждут вас», «В работе», «Аутрич», «Закрыты» со счетчиками, список 380px и ревью выбранного лида рядом, автоматический выбор следующего лида после одобрения/отклонения, клавиши `J` / `K` / `Enter` | Дашборд | ✅ Done |
| [**REV-78**](https://linear.app/revamp-proect/issue/REV-78) | Поиск бизнесов в правой панели 600px с шагами «Где», «Проверка», «Импорт» вместо модального окна: шаг выводится из стора, поэтому закрытие во время поиска и повторное открытие возвращают на тот же шаг; «Выполнять в фоне», индикатор и уведомление о завершении работают как раньше | Дашборд | ✅ Done |
| [**REV-80**](https://linear.app/revamp-proect/issue/REV-80) | Быстрые фильтры очереди ревью по статусу и диапазону оценки (ниже 40, 40–69, 70+): привязаны к группе и сбрасываются при ее смене, подпись «N из M», отдельное пустое состояние с «Сбросить фильтры», `J` / `K` / `Enter` по отфильтрованному списку | Дашборд | ✅ Done |
| [**REV-84**](https://linear.app/revamp-proect/issue/REV-84) | Живая смена макета MVP на шаге «Прототип»: все четыре макета в бандле, переключение в песочнице через `REVAMP_SET_LAYOUT` с анимацией View Transitions без перезагрузки iframe и без LLM; выбор сохраняется `PATCH /mvp/:id/layout` (`rule:manual`), `deploy-queue` перерисовывает опубликованный бандл *(удалено в REV-141)* | MVP | ✅ Done |
| [**REV-65**](https://linear.app/revamp-proect/issue/REV-65) | `PATCH /mvp/:id/tokens`: `400 INVALID_ID` / `404 MVP_NOT_FOUND` без записи вместо `200`, ответ — сохраненный проект MVP; дашборд сохраняет палитру по `_id` MVP, а не лида, и показывает ошибку сохранения | MVP | ✅ Done |
| [**REV-67**](https://linear.app/revamp-proect/issue/REV-67) | Клиент API дашборда типизирует ответы через `Serialized<T>` (`@revamp/shared-types`) от `ILead`, `IAudit`, `IMvpProject` вместо собственных копий; устаревшие поля (`url`, `score`, `contacts.*`, `lcp`, `a11yScore`, скриншоты верхнего уровня) не читаются; лид без `_id` — ошибка «Malformed server response», а не случайный id | Платформа | ✅ Done |
| [**REV-88**](https://linear.app/revamp-proect/issue/REV-88) | Плавающая панель «Инструменты дизайна» поверх превью MVP: цвет бренда и макет в одной перетаскиваемой панели (в пределах вьюпорта на всех ширинах, стрелки и Home с клавиатуры, сворачивание, положение на сессию) вместо статичной строки над iframe *(макет удален в REV-141; панель осталась (REV-140))* | MVP | ✅ Done |
| [**REV-90**](https://linear.app/revamp-proect/issue/REV-90) | Палитра оператора доходит до опубликованного MVP: `PATCH /mvp/:id/tokens` ставит `relayout-mvp`, воркер рендерит сохраненные `colorPalette` и макет, пикер стартует с палитры MVP и блокируется вне `NEEDS_APPROVAL` (`409 MVP_PALETTE_CHANGE_NOT_ALLOWED`) *(заменено REV-139)* | MVP | ✅ Done |
| [**REV-85**](https://linear.app/revamp-proect/issue/REV-85) | Изменение MVP своими словами: поле «Опишите изменение» в панели «Инструменты дизайна», `POST /mvp/:id/edit` → `mvp-edit-queue`, агент правок (`MvpEditOutputSchema`) со Strict Grounding в коде (новые числа, e-mail и ссылки отклоняются, цвет только из бренда и пресетов), сохранение измененных частей и перерисовка бандла до ответа; ошибки `409` / `502` / `504` без частичного применения *(заменено REV-139: изменение пишет генератор страницы)* | MVP | ✅ Done |
| [**REV-92**](https://linear.app/revamp-proect/issue/REV-92) | Свой дизайн MVP через агента правок: спецификация `MvpDesign` (порядок и скрытие секций, устройство первого экрана, стили 11 элементов из токенов, шрифт из системных стеков, плотность, скругления, стиль первого экрана, до 3 своих блоков) применяется шаблоном детерминированно (`templates/design.ts`), переживает перегенерацию и живую смену макета; «Сбросить свой дизайн» (`DELETE /mvp/:id/design`) *(удалено в REV-141)* | MVP | ✅ Done |
| [**REV-93**](https://linear.app/revamp-proect/issue/REV-93) | Свой CSS как запасной слой дизайна MVP: `design.customCss` до 4 КБ, `sanitizeMvpCss` на PostCSS принимает только целиком (свои хуки страницы, без внешних ресурсов, текста и скрытия контента, fixed/sticky только у шапки), проверка перед сохранением и при рендере, агент предпочитает токены *(удалено в REV-141)* | MVP | ✅ Done |
| [**REV-91**](https://linear.app/revamp-proect/issue/REV-91) | Полноэкранное превью MVP `/leads/:id/preview` вне оболочки дашборда: та же песочница и та же панель «Инструменты дизайна» (`MvpDesignTools`), открывается в новой вкладке из шага «Прототип», со ссылкой на опубликованную страницу | MVP | ✅ Done |
| [**REV-96**](https://linear.app/revamp-proect/issue/REV-96) | Превью MVP занимает всю видимую высоту шага «Прототип»: тулбар и превью заполняют карточку, блок «Что изменилось» — под ними с видимой шапкой и открывается прокруткой, а не сжимает превью | MVP | ✅ Done |
| [**REV-98**](https://linear.app/revamp-proect/issue/REV-98) | Предварительная оценка сайтов найденных бизнесов до импорта: один HTTP-запрос к главной странице, разбор DOM без скриптов, простой ли сайт и признаки для редизайна, вердикт «хороший / возможно / слабый» с объяснением (баллы признаков и нужный порог) или «не удалось оценить» с причиной; фильтр и сортировка по вердикту в шаге «Проверка», слабые не предвыбраны | Discovery | ✅ Done |
| [**REV-104**](https://linear.app/revamp-proect/issue/REV-104) | Уникальный макет MVP по структуре оригинала: аудит читает из DOM секции по порядку, первый экран, шапку и плотность (`Audit.siteLayout`, `SiteLayoutSchema`, или `siteLayoutError`), `deriveMvpLayout` выводит вариант и спецификацию дизайна (порядок секций, фото сбоку или фоном `behind`, выравнивание, тон, шапка с логотипом по центру и ссылками на секции, плотность); свой дизайн оператора накладывается поверх, без структуры — выбор по правилам с `site_layout:unread` *(удалено в REV-141)* | MVP | ✅ Done |
| [**REV-109**](https://linear.app/revamp-proect/issue/REV-109) | Главная страница оригинала по секциям (подпроект 1 из REV-108): аудит читает из DOM шапку, блоки REV-104 и подвал — содержание, расположение (`card-grid`, `accordion`, `slider`, `media-beside-text`, …) и измеренный стиль каждой секции, пропуски с причиной и покрытие текста (`Audit.siteSections`, `SiteSectionsSchema`, или `siteSectionsError`); новый вид `features`; MVP не меняется *(удалено в REV-141)* | MVP | ✅ Done |
| [**REV-110**](https://linear.app/revamp-proect/issue/REV-110) | MVP как перестройка главной страницы оригинала по секциям (подпроект 2 из REV-108): вариант макета `original` рендерится без LLM из `Audit.siteSections` (`planRebuild` → `RebuildPlanSchema` → `renderRebuild`, по одному рендереру на расположение), ссылки на другие страницы отбрасываются с записью, форма записи вместо формы оригинала, проверенные контакты, детерминированная настройка (контраст, шрифт, отступы, `alt`) с кодами в `MvpProject.rebuild`; видимый возврат к Bento при `rebuild:unread` / `no_content` / `low_coverage` (< 0,85) / `invalid` / `too_large`; `409 MVP_REBUILD_UNAVAILABLE` и `409 MVP_EDIT_UNSUPPORTED`; чип «Исходный сайт», «Перерисовка…» при смене рендерера; дополнительные правила чтения секций (надзаголовок, варианты под размер экрана, фото-слайды); `scripts/render_rebuild.ts` *(удалено в REV-141)* | MVP | ✅ Done |
| [**REV-112**](https://linear.app/revamp-proect/issue/REV-112) | Возврат к Bento при плоском чтении секций (`rebuild:flat`): на старых табличных версталках читатель возвращает несколько огромных секций без заголовков, покрытие проходит, а перестройка превращается в стену текста; `rebuildEligibility` проверяет долю самой большой секции (> 0,5) и долю секций с заголовком (< 0,25) на странице от 1500 знаков, чип и отказ `409 MVP_REBUILD_UNAVAILABLE` объясняют причину на 5 языках *(удалено в REV-141)* | MVP | ✅ Done |
| [**REV-113**](https://linear.app/revamp-proect/issue/REV-113) | Vision-модель группирует главную страницу на секции только по id (подпроект REV-108): контур страницы из пронумерованных кусков (стилевые заголовки, абзацы по `<br>`, фото, слайды) и тайлы скриншота, ответ `SiteGroupingAnswerSchema` без строк, проверка id и сборка текста со страницы; `Audit.siteSections.source` (`llm`/`rules`), пропуск `unassigned`, измерение `sections` при откате на чтение правилами (отдельная строка в шаге «Аудит» на 5 языках); anident.pl перестраивается вместо Bento, falcodent.pl не хуже *(удалено в REV-141)* | MVP | ✅ Done |
| [**REV-111**](https://linear.app/revamp-proect/issue/REV-111) | Правки перестроенного MVP (подпроект 3 из REV-108): изменение своими словами и сброс своего дизайна работают на `original` через правку перестройки по id (`MvpProject.rebuildEdit`: порядок, скрытие, удаление абзацев и элементов, стиль секций и темы, `customCss` через санитайзер) — модель не пишет текст; `checkRebuildEdit` сверяет id со страницей; правка переживает перегенерацию по тому же аудиту; отчет полноты пересчитывается кодом при каждой повторной публикации; палитра и перегенерация работали и раньше *(удалено в REV-141)* | MVP | ✅ Done |
| [**REV-114**](https://linear.app/revamp-proect/issue/REV-114) | Уровень «модернизированная перестройка» для устаревших сайтов (подпроект 4 из REV-108): код определяет устаревший вид при аудите (`Audit.siteEra`, `SITE_DATED_SIGNS`, порог 3), отдельный текстовый вызов модели выбирает вид по id (`RebuildModernizeService`, `MvpProject.modernize`) с детерминированным `defaultModernDesign` на случай сбоя; новые поля словаря правки (карточки, сторона и заливка фото, фото первого экрана, шкала шрифтов); `PATCH /mvp/:id/layout` с `level`, переключатель «Исходный / Модернизированный» в «Инструментах дизайна»; правка оператора важнее вида; `scripts/render_rebuild.ts --level`, `--record` *(перестройка удалена в REV-141; `Audit.siteEra` остался)* | MVP | ✅ Done |
| [**REV-116**](https://linear.app/revamp-proect/issue/REV-116) | MVP на английском, когда сайт не объявляет язык: экстрактор читает `<html lang>`, затем `<meta http-equiv="content-language">`, затем детерминированно угадывает язык по тексту (en/ru/be/pl/lt, без LLM) и сохраняет источник в `extractedContent.languageSource`; `scripts/render_rebuild.ts` берет язык так же, как аудит (скрипт удален в REV-141) | MVP | ✅ Done |
| [**REV-119**](https://linear.app/revamp-proect/issue/REV-119) | Шаг «Прототип» перечисляет каждое изменение MVP с причиной и пользой для посетителя: группы (доступность, читаемость, скорость, SEO, конверсия и запись, дизайн, правки оператора, убранный контент), привязка к секции и «Показать в превью»; текст собирает код из кодов перестройки, их измерений (`rebuild.facts`), пропусков (`REBUILD_OMISSION_REASONS`), проверок и замеров по шаблонам i18n на пяти языках, без LLM; каждая публикация снимает LCP и CLS опубликованной страницы (`MvpProject.performance`); тесты падают, если у кода или причины нет объяснения *(список по кодам удален в REV-141; замер скорости остался)* | Дашборд, MVP | ✅ Done |
| [**REV-122**](https://linear.app/revamp-proect/issue/REV-122) | Маркированный список при группировке моделью: секция без элементов получает по элементу на строку куска `list` (anident.pl «Dlaczego warto» — 24 пункта вместо 26 абзацев), `faithful` — маркированный список рядом с фото, `modern` — карточки (`rebuildItemsFitCards`); заметка `wall:<i>` о секции с аномально большим числом абзацев (вид `text-wall`) *(удалено в REV-141)* | MVP | ✅ Done |
| [**REV-132**](https://linear.app/revamp-proect/issue/REV-132) | Перестройка только по ответам моделей: группировка секций — только Vision-модель (чтение правилами больше не хранится и не перестраивается; сбой — `Audit.siteSectionsErrorReason`: `not_configured` / `call_failed` / `invalid_answer` / `ineligible`), модернизированный вид — только ответ модели (без `defaultModernDesign`; сбой — `modernize.source: 'failed'`). Без ответа генерация падает с `MVP_REBUILD_UNAVAILABLE` / `MVP_MODERNIZE_UNAVAILABLE` и причиной (`Lead.generationFailure`), перерисовка оставляет прежнюю страницу (`MvpProject.renderFailure`), без Bento и запасного вида; дашборд объясняет причину на 5 языках и предлагает сгенерировать по шаблону (`POST /mvp/generate { layout }`) *(удалено в REV-141)* | MVP | ✅ Done |
| [**REV-135**](https://linear.app/revamp-proect/issue/REV-135) | Эпик: страницу MVP проектирует модель, факты держит код (ADR 17); заменяет перестройку, модернизацию и Bento | MVP | ✅ Done |
| [**REV-136**](https://linear.app/revamp-proect/issue/REV-136) | Бриф, проверки и завершение страницы: `buildMvpSourceBrief`, `checkMvpPage` (`MVP_PAGE_CHECKS`), `checkMvpGrounding`, `finishMvpPage`, переменные темы `--rv-*` | MVP | ✅ Done |
| [**REV-137**](https://linear.app/revamp-proect/issue/REV-137) | Генератор страницы `MvpPageGenerator` (`generate`, `change`), `MVP_PAGE_SYSTEM_PROMPT`, один повтор с причинами, сбои `MVP_PAGE_FAILURES`, записанные ответы, `scripts/generate_mvp_page.ts` | MVP | ✅ Done |
| [**REV-138**](https://linear.app/revamp-proect/issue/REV-138) | Генерация и публикация по новому пути: воркеры ai-gen и deploy, поля `MvpProject` (`page`, `theme`, `grounding`, `versions`), версии `v/<slug>/versions/<n>.html` (не больше 20), публикация одним обновлением | MVP | ✅ Done |
| [**REV-139**](https://linear.app/revamp-proect/issue/REV-139) | Изменения страницы: `POST /mvp/:id/edit` через генератор, `PATCH /mvp/:id/tokens` (цвета с контрастом AA, пары шрифтов), `POST /mvp/:id/versions/:n/restore`, очередь `mvp-page-queue` со сроком задачи | MVP | ✅ Done |
| [**REV-140**](https://linear.app/revamp-proect/issue/REV-140) | Дашборд: флаги фактов с «Показать в превью», «Что изменилось» из измерений, версии, цвета и шрифты в панели «Инструменты дизайна», сбой генерации с «Попробовать снова» | Дашборд | ✅ Done |
| [**REV-141**](https://linear.app/revamp-proect/issue/REV-141) | Удаление прежнего пайплайна: чтение секций, группировка, перестройка, модернизация, Bento, слой дизайна, relayout и их типы, схемы, коды и поля | MVP | ✅ Done |
| [**REV-142**](https://linear.app/revamp-proect/issue/REV-142) | Документация нового пайплайна: AGENTS.md и README кодового репозитория, spec, blueprint, AGENTS, ADR 17, milestones | Документация | ✅ Done |
| [**REV-143**](https://linear.app/revamp-proect/issue/REV-143) | Визуальная самопроверка страницы MVP за флагом `MVP_PAGE_SELF_REVIEW`: снимки готовой страницы на 1440 и 390 px, один вызов ревизии, те же проверки, иначе первая страница; замер на 7 сайтах, флаг выключен по умолчанию | MVP | ✅ Done |
| [**REV-162**](https://linear.app/revamp-proect/issue/REV-162) | «Что изменилось» объясняет каждое изменение дизайна с причиной: модель пишет `{ change, reason }` на языке оператора после `</html>`, код проверяет записи (`MvpDesignChangeSchema`) и хранит список в версии; язык дашборда приходит с «Добавить лид», импортом, генерацией и изменением | MVP | ✅ Done |
| [**REV-258**](https://linear.app/revamp-proect/issue/REV-258) | Эпик E4, шаг 5: владелец отзывает согласие по ссылке из письма (`POST /public/withdrawals`, `/lookup`, токен отзыва отдельно от токена просмотра), одной транзакцией `CONSENTED` → `WITHDRAWN` и отказ бизнеса для всех студий; купленное право, закончившееся раньше срока, даёт пропорциональный возврат `RightRefund` (`floor(цена × неиспользованное / срок)`, задача `partial-refund`, подмёты `PENDING` и `CREATED`, вебхук `refund.updated`, журнал `PARTIAL_REFUND_*`); ADR 28 | Владелец | ✅ Done |
| [**REV-259**](https://linear.app/revamp-proect/issue/REV-259) | Эпик E4, шаг 6 (E4.6): публичные страницы владельца в дашборде (`/check`, `/check/r`, `/check/confirm`, `/check/withdraw` с подтверждением отзыва), `GET /public/captcha` и `TURNSTILE_SITE_KEY`, текст согласия `v2` (`v1` для сохранённых согласий), `consent.text` в виде заявки, нейтральный экран `consented`, опрос в пределах лимита просмотра, токены не попадают в журналы API и nginx; метка «Verified owner request» у входящего лота на витрине | Владелец | ✅ Done |

### Остальные задачи по областям

Задачи сгруппированы по теме, внутри группы идут по номеру. Содержание — заголовок тикета в Linear (он может быть на английском). Ссылки на слитые pull request лежат в документе проекта Linear «Merged REV tickets (archive to 2026-12-13)»; более поздние PR найти по номеру тикета в истории `main`. В список не входят задачи оформления диплома (документ бизнес-анализа: REV-174, REV-175, REV-183 — REV-193) и побочные задачи вне системы (REV-147 — REV-153, REV-159, REV-164, REV-166, эксперименты с геймпадом).

#### Аудит

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-99**](https://linear.app/revamp-proect/issue/REV-99) | Audit LCP and CLS are never measured: getEntriesByType returns no entries | Аудит | ✅ Done |
| [**REV-100**](https://linear.app/revamp-proect/issue/REV-100) | Audit stores fixed metric values when vitals or axe measurement fails | Аудит | ✅ Done |
| [**REV-101**](https://linear.app/revamp-proect/issue/REV-101) | Design critique fallback counts toward the score and is hidden from the operator | Аудит | ✅ Done |
| [**REV-102**](https://linear.app/revamp-proect/issue/REV-102) | Decide: run real Lighthouse or rename lighthouseMetrics and align the spec | Аудит | ✅ Done |
| [**REV-103**](https://linear.app/revamp-proect/issue/REV-103) | Explain what the audit metrics mean in the Audit step | Аудит | ✅ Done |
| [**REV-105**](https://linear.app/revamp-proect/issue/REV-105) | Audit web vitals: speedIndex is a stand-in value and fidOrInp is never measured | Аудит | ✅ Done |
| [**REV-118**](https://linear.app/revamp-proect/issue/REV-118) | Review lead SEO findings and improve SEO metrics in the generated MVP | Аудит | ✅ Done |
| [**REV-124**](https://linear.app/revamp-proect/issue/REV-124) | Complex sites: skip the automatic redesign MVP, offer SEO and web-standards fixes only | MVP | ✅ Done |
| [**REV-144**](https://linear.app/revamp-proect/issue/REV-144) | Relative preload links crash the workers (happy-dom Invalid URL) | Аудит | ✅ Done |
| [**REV-145**](https://linear.app/revamp-proect/issue/REV-145) | Lead stays AUDITING forever when its audit job stalls out | Аудит | ✅ Done |
| [**REV-163**](https://linear.app/revamp-proect/issue/REV-163) | Shared Chromium restart closes the browser under in-flight contexts | Аудит | ✅ Done |
| [**REV-260**](https://linear.app/revamp-proect/issue/REV-260) | Audit crawler can reach internal addresses through DNS, redirects and subresources | Аудит | ✅ Done |

#### Поиск бизнесов

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-106**](https://linear.app/revamp-proect/issue/REV-106) | Add a "real estate agency" niche to the business finder | Поиск бизнесов | ✅ Done |
| [**REV-107**](https://linear.app/revamp-proect/issue/REV-107) | Find businesses: search again with the same parameters, skipping businesses already checked | Поиск бизнесов | ✅ Done |

#### Прототип и модели

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-54**](https://linear.app/revamp-proect/issue/REV-54) | Add layout variability to generated MVPs instead of one fixed Bento structure | Прототип и модели | ✅ Done |
| [**REV-58**](https://linear.app/revamp-proect/issue/REV-58) | Split MVP layout leaves an empty cell in the gallery grid with four images | Прототип и модели | ✅ Done |
| [**REV-81**](https://linear.app/revamp-proect/issue/REV-81) | Show a detailed summary of what the generated MVP changed vs. the original site | Прототип и модели | ✅ Done |
| [**REV-94**](https://linear.app/revamp-proect/issue/REV-94) | Move "What changed" summary below the MVP preview | Прототип и модели | ✅ Done |
| [**REV-108**](https://linear.app/revamp-proect/issue/REV-108) | Build the MVP as a faithful rebuild of the original site, then tune it, instead of a templated page | Прототип и модели | ✅ Done |
| [**REV-115**](https://linear.app/revamp-proect/issue/REV-115) | Duplicate React key "phone" in MvpChangeSummary business-data chips | Прототип и модели | ✅ Done |
| [**REV-133**](https://linear.app/revamp-proect/issue/REV-133) | Section grouping rejected when the site's logo is a CSS background (logo N is not an image) | Прототип и модели | ✅ Done |
| [**REV-161**](https://linear.app/revamp-proect/issue/REV-161) | Design tools: the Fonts label overlaps "The page's own fonts" when no pairing is saved | Прототип и модели | ✅ Done |
| [**REV-182**](https://linear.app/revamp-proect/issue/REV-182) | Investigate System 1 (fast/cheap) LLM for simple pipeline steps | Прототип и модели | ✅ Done |
| [**REV-243**](https://linear.app/revamp-proect/issue/REV-243) | MVP preview shows "no prototype" when the request fails; tell a missing MVP from a server error | Прототип и модели | ✅ Done |

#### Аутрич

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-60**](https://linear.app/revamp-proect/issue/REV-60) | "Send test email" reports success without sending anything | Аутрич | ✅ Done |
| [**REV-126**](https://linear.app/revamp-proect/issue/REV-126) | Before/After banner shows a hard-coded MVP score of 95 | Аутрич | ✅ Done |
| [**REV-127**](https://linear.app/revamp-proect/issue/REV-127) | Email step crops the Before/After banner's measured values out of the attachment preview | Аутрич | ✅ Done |
| [**REV-128**](https://linear.app/revamp-proect/issue/REV-128) | Outreach email calls every MVP a "Bento prototype", including rebuilds of the original site | Аутрич | ✅ Done |
| [**REV-196**](https://linear.app/revamp-proect/issue/REV-196) | Implement PUT /outreach/:id/draft and GET /analytics/overview | Аутрич | ✅ Done |
| [**REV-222**](https://linear.app/revamp-proect/issue/REV-222) | Docs: describe per-studio mailbox sending as the design; mark the platform-wide email provider as interim | Аутрич | ✅ Done |
| [**REV-223**](https://linear.app/revamp-proect/issue/REV-223) | Default outreach draft signs as "the Revamp SaaS team" instead of the studio sending it | Аутрич | ✅ Done |
| [**REV-301**](https://linear.app/revamp-proect/issue/REV-301) | Email step: the inbox preview shows the phone number as the recipient and a guessed address | Аутрич | ✅ Done |

#### Дашборд

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-47**](https://linear.app/revamp-proect/issue/REV-47) | Support keyboard shortcuts (hotkeys) in the operator dashboard | Дашборд | ✅ Done |
| [**REV-71**](https://linear.app/revamp-proect/issue/REV-71) | Redesign dashboard UI layout: sizing, placement, and cognitive-load reduction across pages | Дашборд | ✅ Done |
| [**REV-75**](https://linear.app/revamp-proect/issue/REV-75) | Replace default app icon: favicon and sidebar logo | Дашборд | ✅ Done |
| [**REV-76**](https://linear.app/revamp-proect/issue/REV-76) | Dashboard app shell and routes for the review-queue layout (icon rail, All leads, Settings) | Дашборд | ✅ Done |
| [**REV-83**](https://linear.app/revamp-proect/issue/REV-83) | Audit step: stack findings below the screenshot on smaller screens instead of a squeezed 380px sidebar | Дашборд | ✅ Done |
| [**REV-86**](https://linear.app/revamp-proect/issue/REV-86) | Selected lead disappears from the review queue when its status crosses buckets while it's open | Дашборд | ✅ Done |
| [**REV-89**](https://linear.app/revamp-proect/issue/REV-89) | Add a full-screen button for the selected lead in Review queue's right pane | Дашборд | ✅ Done |
| [**REV-97**](https://linear.app/revamp-proect/issue/REV-97) | Show keyboard shortcut hints on the interface elements they trigger | Дашборд | ✅ Done |
| [**REV-212**](https://linear.app/revamp-proect/issue/REV-212) | Dashboard: global ErrorBoundary and client error logging | Дашборд | ✅ Done |
| [**REV-214**](https://linear.app/revamp-proect/issue/REV-214) | Dashboard: mobile layout at 375 px on every page | Дашборд | ✅ Done |
| [**REV-245**](https://linear.app/revamp-proect/issue/REV-245) | Review queue on desktop: check and fix scrolling, especially with a lead card open | Дашборд | ✅ Done |
| [**REV-246**](https://linear.app/revamp-proect/issue/REV-246) | Dashboard: split api/client.ts into a shared transport and per-area request modules | Дашборд | ✅ Done |
| [**REV-247**](https://linear.app/revamp-proect/issue/REV-247) | Dashboard: move flow logic out of the large screen components into hooks | Дашборд | ✅ Done |
| [**REV-248**](https://linear.app/revamp-proect/issue/REV-248) | Dashboard load performance: measure first, then load the routes that need it lazily | Дашборд | ✅ Done |
| [**REV-249**](https://linear.app/revamp-proect/issue/REV-249) | Dashboard: upgrade Material UI from v6 to the current major (9.x) | Дашборд | ✅ Done |
| [**REV-251**](https://linear.app/revamp-proect/issue/REV-251) | All leads table: the DataGrid header lost its sunken background after the Data Grid v9 upgrade | Дашборд | ✅ Done |
| [**REV-252**](https://linear.app/revamp-proect/issue/REV-252) | All leads table: the Actions column is cut off at 1440 px | Дашборд | ✅ Done |
| [**REV-253**](https://linear.app/revamp-proect/issue/REV-253) | Dashboard load: load only the active interface language | Дашборд | ✅ Done |
| [**REV-290**](https://linear.app/revamp-proect/issue/REV-290) | All leads table: chip labels in ru/be/pl/lt are cut off at 1440 px | Дашборд | ✅ Done |

#### Платформа и API

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-64**](https://linear.app/revamp-proect/issue/REV-64) | API layering: move business logic out of route files into controllers and services | Платформа и API | ✅ Done |
| [**REV-66**](https://linear.app/revamp-proect/issue/REV-66) | /health returns 200 when MongoDB or Redis is down; API shutdown leaves Redis open | Платформа и API | ✅ Done |
| [**REV-68**](https://linear.app/revamp-proect/issue/REV-68) | Share findGenerationAudit between the API and the workers through @revamp/db | Платформа и API | ✅ Done |
| [**REV-70**](https://linear.app/revamp-proect/issue/REV-70) | Same BullMQ queue declared with different retry options in the API and the workers | Платформа и API | ✅ Done |
| [**REV-95**](https://linear.app/revamp-proect/issue/REV-95) | One-command local setup and start for a fresh clone | Платформа и API | ✅ Done |
| [**REV-134**](https://linear.app/revamp-proect/issue/REV-134) | Update PROJECT_COMPLETION_REPORT to the current state of main | Платформа и API | ✅ Done |
| [**REV-168**](https://linear.app/revamp-proect/issue/REV-168) | Prepare the repo for open-source release | Платформа и API | ✅ Done |
| [**REV-178**](https://linear.app/revamp-proect/issue/REV-178) | Publish OpenAPI 3.0 specification for the API | Платформа и API | ✅ Done |
| [**REV-180**](https://linear.app/revamp-proect/issue/REV-180) | Create ER diagram and document indexes for the database | Платформа и API | ✅ Done |
| [**REV-195**](https://linear.app/revamp-proect/issue/REV-195) | Rate limiting on the API | Платформа и API | ✅ Done |
| [**REV-198**](https://linear.app/revamp-proect/issue/REV-198) | Run the app under least-privilege MongoDB users with read, write and admin roles | Платформа и API | ✅ Done |
| [**REV-199**](https://linear.app/revamp-proect/issue/REV-199) | Add a reproducible seed dataset for demo and grading (npm run db:seed) | Платформа и API | ✅ Done |
| [**REV-200**](https://linear.app/revamp-proect/issue/REV-200) | Write the MongoDB data dictionary: required fields, Mixed field validation, integrity and data quality | Платформа и API | ✅ Done |
| [**REV-201**](https://linear.app/revamp-proect/issue/REV-201) | One MVP and one campaign per lead is not enforced: leadId has no unique index behind the upserts | Платформа и API | ✅ Done |
| [**REV-202**](https://linear.app/revamp-proect/issue/REV-202) | Adding a lead is not atomic: a failed audit write or enqueue leaves a lead stuck in QUEUED | Платформа и API | ✅ Done |
| [**REV-203**](https://linear.app/revamp-proect/issue/REV-203) | Approving outreach is not atomic: a failed campaign write or enqueue strands the lead in SCHEDULED | Платформа и API | ✅ Done |
| [**REV-204**](https://linear.app/revamp-proect/issue/REV-204) | Workers startup recovery queues paid MVP generation for seeded demo leads | Платформа и API | ✅ Done |
| [**REV-205**](https://linear.app/revamp-proect/issue/REV-205) | Cut the context agents load per session: split AGENTS.md by area and index the docs | Платформа и API | ✅ Done |
| [**REV-263**](https://linear.app/revamp-proect/issue/REV-263) | OpenAPI: document the five E4 operations missing from the specification | Платформа и API | ✅ Done |
| [**REV-285**](https://linear.app/revamp-proect/issue/REV-285) | Database indexes: fix the outbox list plan and drop unread indexes | Платформа и API | ✅ Done |
| [**REV-287**](https://linear.app/revamp-proect/issue/REV-287) | API: stop sending __v in lot and platform scan responses | Платформа и API | ✅ Done |
| [**REV-293**](https://linear.app/revamp-proect/issue/REV-293) | An empty TURNSTILE_SITE_KEY= makes the API environment check fail | Платформа и API | ✅ Done |

#### Студии и доступ (E1–E2)

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-169**](https://linear.app/revamp-proect/issue/REV-169) | E1: Multi-tenancy (organizations, roles, tenant-scoped data) | Студии и доступ (E1–E2) | ✅ Done |
| [**REV-170**](https://linear.app/revamp-proect/issue/REV-170) | E2: Contact registry and contact rights | Студии и доступ (E1–E2) | ✅ Done |
| [**REV-206**](https://linear.app/revamp-proect/issue/REV-206) | E1.1: Organizations, users and email-and-password sign-in | Студии и доступ (E1–E2) | ✅ Done |
| [**REV-207**](https://linear.app/revamp-proect/issue/REV-207) | E1.2: Roles (owner, operator, viewer) and invitations | Студии и доступ (E1–E2) | ✅ Done |
| [**REV-208**](https://linear.app/revamp-proect/issue/REV-208) | E1.3: Split shared Business from tenant-owned Lead | Студии и доступ (E1–E2) | ✅ Done |
| [**REV-209**](https://linear.app/revamp-proect/issue/REV-209) | E1.4: Tenant-scoped data-access layer and API | Студии и доступ (E1–E2) | ✅ Done |
| [**REV-210**](https://linear.app/revamp-proect/issue/REV-210) | E1.5: Tenant-scoped workers and migration of existing data | Студии и доступ (E1–E2) | ✅ Done |
| [**REV-221**](https://linear.app/revamp-proect/issue/REV-221) | E1.6: Each studio sends outreach under its own sender; delivery is simulated in an in-app outbox | Студии и доступ (E1–E2) | ✅ Done |
| [**REV-224**](https://linear.app/revamp-proect/issue/REV-224) | E2.1: Contact registry: contact rights, cooldown and opt-out records in @revamp/db | Студии и доступ (E1–E2) | ✅ Done |
| [**REV-225**](https://linear.app/revamp-proect/issue/REV-225) | E2.2: Adding a lead or importing from discovery claims the contact right, or is refused | Студии и доступ (E1–E2) | ✅ Done |
| [**REV-226**](https://linear.app/revamp-proect/issue/REV-226) | E2.3: Outreach needs an active contact right: approval refused and queued sends cancelled after expiry | Студии и доступ (E1–E2) | ✅ Done |
| [**REV-227**](https://linear.app/revamp-proect/issue/REV-227) | E2.4: An opt-out blocks every studio and cancels queued emails at once | Студии и доступ (E1–E2) | ✅ Done |
| [**REV-228**](https://linear.app/revamp-proect/issue/REV-228) | E2.5: Dashboard shows the contact right and explains every refusal | Студии и доступ (E1–E2) | ✅ Done |
| [**REV-229**](https://linear.app/revamp-proect/issue/REV-229) | Dashboard: the All leads contact-right chip is cut off before the year | Студии и доступ (E1–E2) | ✅ Done |

#### Рынок, лоты и оплата (E3)

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-171**](https://linear.app/revamp-proect/issue/REV-171) | E3: Purchase of contact rights, masked listings and payments | Рынок, лоты и оплата (E3) | ✅ Done |
| [**REV-231**](https://linear.app/revamp-proect/issue/REV-231) | E3.1: Deterministic lot price from the audit | Рынок, лоты и оплата (E3) | ✅ Done |
| [**REV-232**](https://linear.app/revamp-proect/issue/REV-232) | E3.2: Lots and the platform audit of a business before any studio owns it | Рынок, лоты и оплата (E3) | ✅ Done |
| [**REV-233**](https://linear.app/revamp-proect/issue/REV-233) | E3.3: Masked lot listings API with the k threshold and a per-tenant rate limit | Рынок, лоты и оплата (E3) | ✅ Done |
| [**REV-234**](https://linear.app/revamp-proect/issue/REV-234) | E3.4: Buy a lot: reservation, Stripe payment, the right granted exactly once, ledger | Рынок, лоты и оплата (E3) | ✅ Done |
| [**REV-235**](https://linear.app/revamp-proect/issue/REV-235) | E3.5: Re-check the site before granting and refund invalid businesses | Рынок, лоты и оплата (E3) | ✅ Done |
| [**REV-236**](https://linear.app/revamp-proect/issue/REV-236) | E3.6: Studio interests in a niche and a city | Рынок, лоты и оплата (E3) | ✅ Done |
| [**REV-237**](https://linear.app/revamp-proect/issue/REV-237) | E3.7: Scan on demand and release lots at published times | Рынок, лоты и оплата (E3) | ✅ Done |
| [**REV-238**](https://linear.app/revamp-proect/issue/REV-238) | E3.8: Dashboard market: listings, buy flow, interests and the admin page | Рынок, лоты и оплата (E3) | ✅ Done |
| [**REV-239**](https://linear.app/revamp-proect/issue/REV-239) | E3.9: Market simulation comparing pricing rules | Рынок, лоты и оплата (E3) | ✅ Done |
| [**REV-241**](https://linear.app/revamp-proect/issue/REV-241) | A failed Stripe refund stays in REFUNDING with no automatic retry | Рынок, лоты и оплата (E3) | ✅ Done |
| [**REV-242**](https://linear.app/revamp-proect/issue/REV-242) | Lower the price of a lot for each release slot it stays unsold | Рынок, лоты и оплата (E3) | ✅ Done |

#### Входящий поток владельца (E4)

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-172**](https://linear.app/revamp-proect/issue/REV-172) | E4: Inbound flow: public owner audit and consent | Входящий поток владельца (E4) | ✅ Done |
| [**REV-254**](https://linear.app/revamp-proect/issue/REV-254) | E4.1: Public owner check: request record, captcha, rate limits and the audit result | Входящий поток владельца (E4) | ✅ Done |
| [**REV-255**](https://linear.app/revamp-proect/issue/REV-255) | E4.2: Owner confirms an email address of the business; simulated platform outbox | Входящий поток владельца (E4) | ✅ Done |
| [**REV-256**](https://linear.app/revamp-proect/issue/REV-256) | E4.3: Owner prototype: a platform-owned preview generated after the address is confirmed | Входящий поток владельца (E4) | ✅ Done |
| [**REV-257**](https://linear.app/revamp-proect/issue/REV-257) | E4.4: Owner consent creates a verified inbound lot sold through the E3 market | Входящий поток владельца (E4) | ✅ Done |
| [**REV-261**](https://linear.app/revamp-proect/issue/REV-261) | Public owner check: per-domain limit on the registrable domain (eTLD+1) | Входящий поток владельца (E4) | ✅ Done |

#### Приватность и право

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-176**](https://linear.app/revamp-proect/issue/REV-176) | Write Privacy Notice and Data Processing Agreement | Приватность и право | ✅ Done |
| [**REV-294**](https://linear.app/revamp-proect/issue/REV-294) | Enforce the retention periods of the privacy notice (TTL and sweeps) | Приватность и право | ✅ Done |
| [**REV-295**](https://linear.app/revamp-proect/issue/REV-295) | Data-subject requests: erase or anonymise a lead, export a person data | Приватность и право | ✅ Done |
| [**REV-296**](https://linear.app/revamp-proect/issue/REV-296) | Require a random IP_SALT in production and drop the code default | Приватность и право | ✅ Done |
| [**REV-297**](https://linear.app/revamp-proect/issue/REV-297) | Mask the recipient address in the email workers logs | Приватность и право | ✅ Done |
| [**REV-298**](https://linear.app/revamp-proect/issue/REV-298) | Apply per-country email-marketing rules before approval (Poland, Lithuania) | Приватность и право | ✅ Done |
| [**REV-299**](https://linear.app/revamp-proect/issue/REV-299) | Backups: deleted personal data survives 7 days on the server only | Приватность и право | ✅ Done |
| [**REV-300**](https://linear.app/revamp-proect/issue/REV-300) | Native-speaker and legal review of the privacy documents and consent text v3 | Приватность и право | ✅ Done |

#### Тесты

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-57**](https://linear.app/revamp-proect/issue/REV-57) | Flaky test: CookieConsentService "handles a banner injected shortly after load" fails under full-suite load | Тесты | ✅ Done |
| [**REV-69**](https://linear.app/revamp-proect/issue/REV-69) | Add component tests for the main dashboard screens | Тесты | ✅ Done |
| [**REV-74**](https://linear.app/revamp-proect/issue/REV-74) | Flaky test: GET /leads "should pass a validated complexity filter to the service" fails under full-suite load | Тесты | ✅ Done |
| [**REV-117**](https://linear.app/revamp-proect/issue/REV-117) | Flaky MvpRebuildLevelToggle test: poll tick races the layout save's answer under load | Тесты | ✅ Done |
| [**REV-125**](https://linear.app/revamp-proect/issue/REV-125) | PrototypeLayoutPicker.spec.ts fails under parallel load (re-render wait tests) | Тесты | ✅ Done |
| [**REV-129**](https://linear.app/revamp-proect/issue/REV-129) | Flaky test: PrototypeLayoutPicker "stops waiting when a repeated pick of the original falls back" fails under load | Тесты | ✅ Done |
| [**REV-179**](https://linear.app/revamp-proect/issue/REV-179) | Measure and enforce 70% test coverage | Тесты | ✅ Done |
| [**REV-213**](https://linear.app/revamp-proect/issue/REV-213) | Dashboard: browser e2e tests with Playwright | Тесты | ✅ Done |
| [**REV-215**](https://linear.app/revamp-proect/issue/REV-215) | Property-based tests for the lead state machine and an API contract test | Тесты | ✅ Done |
| [**REV-216**](https://linear.app/revamp-proect/issue/REV-216) | Load test: a repeatable autocannon run for the main API reads and the add-lead path | Тесты | ✅ Done |
| [**REV-230**](https://linear.app/revamp-proect/issue/REV-230) | Tests: real-Chromium specs fail under machine load in the full suite; run them in their own project with fitting timeouts | Тесты | ✅ Done |
| [**REV-240**](https://linear.app/revamp-proect/issue/REV-240) | Flaky test: GET /health "should treat an ioredis connect status as connected" gets 503 in CI | Тесты | ✅ Done |
| [**REV-250**](https://linear.app/revamp-proect/issue/REV-250) | Flaky test: observability 5xx/unmatched log levels under load | Тесты | ✅ Done |
| [**REV-292**](https://linear.app/revamp-proect/issue/REV-292) | Flaky e2e: analytics.e2e.ts clicks the rail before the queue auto-select rewrites the URL | Тесты | ✅ Done |

#### CI/CD

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-177**](https://linear.app/revamp-proect/issue/REV-177) | Add CI/CD pipeline (GitHub Actions) | CI/CD | ✅ Done |
| [**REV-194**](https://linear.app/revamp-proect/issue/REV-194) | Finish CI/CD setup in GitHub: branch protection and production secrets | CI/CD | ✅ Done |
| [**REV-262**](https://linear.app/revamp-proect/issue/REV-262) | Fix vulnerable dependencies and fail CI on high or critical npm audit findings | CI/CD | ✅ Done |
| [**REV-271**](https://linear.app/revamp-proect/issue/REV-271) | CI/CD: document the pipeline (diagram, tool, stages and why, artifacts, environments) and the criterion table | CI/CD | ✅ Done |
| [**REV-272**](https://linear.app/revamp-proect/issue/REV-272) | CI: add a Prettier format check (script, gate step and a clean tree) | CI/CD | ✅ Done |
| [**REV-273**](https://linear.app/revamp-proect/issue/REV-273) | CI: show the number of tests and the lint result in the run summary | CI/CD | ✅ Done |
| [**REV-274**](https://linear.app/revamp-proect/issue/REV-274) | CI: split the one Gates job into parallel lint, typecheck, test and build jobs; upload build output; cache Docker layers | CI/CD | ✅ Done |
| [**REV-275**](https://linear.app/revamp-proect/issue/REV-275) | CI/CD: make quality gates enforceable on main (branch protection, required review) and add pipeline notifications | CI/CD | ✅ Done |
| [**REV-276**](https://linear.app/revamp-proect/issue/REV-276) | CD: external smoke check after deploy, and run the database migration step in the pipeline | CI/CD | ✅ Done |
| [**REV-286**](https://linear.app/revamp-proect/issue/REV-286) | CI: image scan fails on new Go CVEs in third-party images | CI/CD | ✅ Done |
| [**REV-288**](https://linear.app/revamp-proect/issue/REV-288) | CI image scan: third-party findings warn on PRs and main, block weekly | CI/CD | ✅ Done |

#### Контейнеры и продакшен

| Задача | Содержание | Область | Статус |
|:---:|---|---|:---:|
| [**REV-211**](https://linear.app/revamp-proect/issue/REV-211) | Provision the production server and run the first deployment | Контейнеры и продакшен | ✅ Done |
| [**REV-217**](https://linear.app/revamp-proect/issue/REV-217) | Docker images: add .dockerignore, non-root workers and dashboard, workers image under 1 GB, pinned tags | Контейнеры и продакшен | ✅ Done |
| [**REV-218**](https://linear.app/revamp-proect/issue/REV-218) | Compose: start the whole stack with docker compose up, isolated networks, no hardcoded credentials | Контейнеры и продакшен | ✅ Done |
| [**REV-219**](https://linear.app/revamp-proect/issue/REV-219) | Containers: README section with image and container descriptions, ENV table, architecture diagram, resource needs | Контейнеры и продакшен | ✅ Done |
| [**REV-220**](https://linear.app/revamp-proect/issue/REV-220) | Containers (maximum level): JSON logs, Prometheus metrics, compose overrides, Docker secrets, debug mode | Контейнеры и продакшен | ✅ Done |
| [**REV-244**](https://linear.app/revamp-proect/issue/REV-244) | Setup: the pinned MinIO and mc images return HTTP 401; document and use images anyone can pull | Контейнеры и продакшен | ✅ Done |
| [**REV-264**](https://linear.app/revamp-proect/issue/REV-264) | Containers: README table "criterion → where implemented → how to verify" | Контейнеры и продакшен | ✅ Done |
| [**REV-265**](https://linear.app/revamp-proect/issue/REV-265) | Containers: per-container description (env, healthcheck, volumes) and measured metrics (build time, sizes before/after, cold start, runtime load) | Контейнеры и продакшен | ✅ Done |
| [**REV-266**](https://linear.app/revamp-proect/issue/REV-266) | Containers (maximum level): custom shared base image and a build pipeline that cleans up old images | Контейнеры и продакшен | ✅ Done |
| [**REV-267**](https://linear.app/revamp-proect/issue/REV-267) | Containers: scan images for known CVEs in CI and fail on high severity | Контейнеры и продакшен | ✅ Done |
| [**REV-268**](https://linear.app/revamp-proect/issue/REV-268) | Containers (maximum level): a separate test environment compose file with override files for dev, test and prod | Контейнеры и продакшен | ✅ Done |
| [**REV-269**](https://linear.app/revamp-proect/issue/REV-269) | Containers (maximum level): centralized logging (Loki) and per-container performance metrics (cAdvisor) in the monitoring profile | Контейнеры и продакшен | ✅ Done |
| [**REV-270**](https://linear.app/revamp-proect/issue/REV-270) | Containers: hardening gaps (stop grace period, runtime restrictions, patch-pinned database images, missing healthchecks) | Контейнеры и продакшен | ✅ Done |
| [**REV-289**](https://linear.app/revamp-proect/issue/REV-289) | Containers: bump grafana/alloy to v1.23.0 | Контейнеры и продакшен | ✅ Done |
| [**REV-291**](https://linear.app/revamp-proect/issue/REV-291) | Containers: API image fails the scan on BusyBox CVE; apply Alpine updates at build time | Контейнеры и продакшен | ✅ Done |

### Шаблон Definition of Done (заполняется для каждого тикета)
Флажки ниже — шаблон чек-листа, который проходит каждый тикет перед слиянием, а не список незавершенной работы. Актуальный перечень лежит в кодовом репозитории: `docs/agents/ticket-pipeline.md`, §5.

- [ ] Тикет в команде REV с разделами `Problem`, `Expected`, `Acceptance criteria` и меткой `Bug` / `Feature`.
- [ ] Тесты Vitest для всех затронутых слоев (схемы, сервисы, эндпоинты, воркеры, сторы); падающий тест написан до исправления.
- [ ] Локальные гейты пройдены: `npm audit --audit-level=high`, `npm run format:check`, `npm run build:packages`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.
- [ ] `npm run test:e2e`, если изменение касается дашборда, входа в API или ревью лида.
- [ ] Изменение проверено в запущенном приложении и в Chrome, без новых ошибок в консоли.
- [ ] Новые строки интерфейса добавлены во все 5 словарей (en, ru, be, pl, lt).
- [ ] Документация обновлена: `README.md`, файлы `AGENTS.md`, `.env.example`, `../Revamp-docs`; индекс пересобран (`npm run docs:index`).
- [ ] PR с разделами `Problem` / `Changes` / `Verification` привязан к тикету; после слияния в `main` (при зеленом CI) тикет переведен в `Done`.

### Итоги по направлениям
* **Аудит:** полностраничные скриншоты с автопрокруткой и ограничением высоты; закрытие cookie-баннеров 11 платформ согласия и по тексту кнопки на 8 языках.
* **Качество MVP:** контент, контакты и язык исходного сайта; никаких выдуманных данных (в рабочем коде нет mock-данных и mock-провайдеров, REV-45); отчет полноты с баллом и проверенными цитатами LLM; дополнительное подтверждение при критических проблемах.
* **LLM:** единый `LlmClient`, каталог провайдеров и моделей, выбор оператором на каждую генерацию, локальный Claude Code CLI, отчет доступности провайдеров от воркеров.
* **Лидогенерация:** поиск на OpenStreetMap и Google Places, автоопределение города, ревью и выборочный импорт кандидатов; устойчивая идентичность лидов (REV-35) и фоновый поиск с прогрессом и уведомлением (REV-40, REV-41) сделаны; позже добавлены повторный поиск без уже проверенных бизнесов и ниша «агентство недвижимости» (REV-106, REV-107).
* **Дашборд:** английский как исходный язык, локализация на 5 языков, перегенерация MVP, чек-лист полноты.
* **Аудит (после REV-44):** LCP и CLS измеряются в странице, сбойный замер не заменяется значением (REV-99, REV-100, REV-105), Lighthouse не запускается (REV-102); защита от обращений краулера во внутренние адреса (REV-260); устойчивость воркеров к зависшим заданиям и перезапуску браузера (REV-145, REV-163).
* **Прототип и модели:** страницу MVP проектирует модель, факты держит код (REV-135 — REV-143, REV-162); прежние шаблон Bento и перестройка по секциям удалены (REV-141).
* **Аутрич:** одна отправка на одобрение, письмо как в превью, отписка в один клик (REV-61, REV-72, REV-73); доставка имитируется по замыслу, письмо от отправителя студии попадает в outbox (REV-221); правила рассылки по странам (REV-298).
* **Дашборд:** очередь ревью и ревью лида в три шага (REV-77, REV-79), тема с контрастом WCAG AA (REV-49), обновление Material UI до 9.x (REV-249), ленивая загрузка маршрутов и одного языка интерфейса (REV-248, REV-253), мобильная раскладка на 375 px (REV-214).
* **Платформа и API:** один автомат статусов лида, один формат ошибок, слои routes → controllers → services (REV-62, REV-63, REV-64), справочник OpenAPI из кода (REV-178, REV-263), ограничение частоты запросов (REV-195), транзакционное добавление лида и одобрение (REV-202, REV-203), уникальные индексы, словарь данных и демонстрационные данные (REV-199 — REV-201).
* **Студии и доступ (E1–E2):** организации, вход по паролю, роли и приглашения, изоляция данных студий (REV-206 — REV-210); реестр прав на контакт, отказ от рассылки действует для всех студий (REV-224 — REV-228).
* **Рынок, лоты и оплата (E3):** детерминированная цена лота, маскированные объявления с порогом k, покупка с оплатой в тестовом режиме Stripe, проверка сайта перед выдачей права и возврат, интересы студий, витрина и страница администратора (REV-231 — REV-239, REV-241, REV-242).
* **Входящий поток владельца (E4):** публичная проверка сайта владельцем с капчей и лимитами, подтверждение адреса, прототип для владельца, согласие, которое создает проверенный входящий лот, и отзыв согласия с пропорциональным возвратом (REV-254 — REV-259, REV-261).
* **Приватность и право:** уведомление о конфиденциальности и соглашение об обработке данных (REV-176), сроки хранения через TTL и ежедневную чистку, удаление и выгрузка данных субъекта, обязательный `IP_SALT`, маскирование адресатов в журналах, резервные копии, юридическая проверка текста согласия (REV-294 — REV-300).
* **Тесты:** компонентные тесты основных экранов (REV-69), браузерные e2e-тесты Playwright (REV-213), property-based тесты автоматов статусов и контрактный тест OpenAPI (REV-215), нагрузочный замер autocannon как ручной (REV-216), порог покрытия 70 % (REV-179), отдельный проект для тестов с настоящим браузером (REV-230).
* **CI/CD:** GitHub Actions с параллельными заданиями и обязательной проверкой `Gates` (REV-177, REV-274), `npm audit`, Prettier, сводка в запуске, защита ветки `main` и уведомления (REV-262, REV-272, REV-273, REV-275), развертывание из `main` с внешней проверкой и миграциями (REV-276).
* **Контейнеры и продакшен:** образы без root от общего базового образа, весь стек одной командой, секреты Docker, метрики и журналы Grafana, проверка образов на CVE (REV-217 — REV-220, REV-264 — REV-270, REV-291); боевой экземпляр на одном сервере (REV-211).

---

Связанные проектные документы:
* Архитектура и стек: [`blueprint.md`](./blueprint.md)
* Спецификация требований (SRS): [`spec.md`](./spec.md)
* Исследования и сценарии: [`research.md`](./research.md)
* Инструкции для ИИ-агентов: [`AGENTS.md`](./AGENTS.md)
