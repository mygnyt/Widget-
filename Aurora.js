// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-purple; icon-glyph: sun;

/**
 * ✨ AURORA — живой виджет-дашборд для Scriptable (iOS)
 *
 * Что умеет:
 *  • Фон-градиент, который меняется по времени суток (ночь / рассвет / день / закат)
 *  • Погода по геолокации (Open-Meteo, без API-ключа) + почасовой прогноз
 *  • Кольца прогресса: день, неделя, месяц, год
 *  • Батарея, фаза Луны, восход/закат
 *  • Живой таймер до Нового года, цитата дня
 *  • Поддержка размеров: small / medium / large / extraLarge
 *    и виджетов экрана блокировки (circular / rectangular / inline)
 *  • Кэш: если нет интернета — покажет последние данные
 *
 * Запуск в приложении открывает меню с превью всех размеров.
 */

// ═══════════════════════════ НАСТРОЙКИ ═══════════════════════════

const CONFIG = {
  name: "",                 // Ваше имя для приветствия (например "Алекс"), можно оставить пустым
  units: "celsius",         // "celsius" или "fahrenheit"
  fallbackLocation: {       // Если геолокация недоступна
    latitude: 55.7558,
    longitude: 37.6173,
    city: "Москва",
  },
  refreshMinutes: 20,       // Как часто просить iOS обновлять виджет
  hourlyCount: 6,           // Сколько часов показывать в прогнозе (large)
  accent: null,             // Свой акцентный цвет, например "#FFD166" (null — авто)
};

// ═══════════════════════════ УТИЛИТЫ ═════════════════════════════

const fm = FileManager.local();
const CACHE_DIR = fm.joinPath(fm.documentsDirectory(), "aurora-cache");
if (!fm.fileExists(CACHE_DIR)) fm.createDirectory(CACHE_DIR, true);

function cacheWrite(key, data) {
  try {
    fm.writeString(fm.joinPath(CACHE_DIR, key + ".json"), JSON.stringify(data));
  } catch (e) { console.warn("cache write failed: " + e); }
}

function cacheRead(key) {
  const p = fm.joinPath(CACHE_DIR, key + ".json");
  if (!fm.fileExists(p)) return null;
  try { return JSON.parse(fm.readString(p)); } catch (e) { return null; }
}

const pad = (n) => String(n).padStart(2, "0");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmtTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const WEEKDAYS = ["Воскресенье", "Понедельник", "Вторник", "Среда",
  "Четверг", "Пятница", "Суббота"];
const WEEKDAYS_SHORT = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

// ═══════════════════════════ ТЕМА ════════════════════════════════

function getTheme(date, isDay) {
  const h = date.getHours() + date.getMinutes() / 60;
  let theme;
  if (h >= 5 && h < 8) {
    theme = { name: "dawn", greeting: "Доброе утро",
      colors: ["#2E1A47", "#7B3F72", "#F28C6B"], accent: "#FFC48C", icon: "sunrise.fill" };
  } else if (h >= 8 && h < 17) {
    theme = { name: "day", greeting: "Добрый день",
      colors: ["#1565C0", "#2E8BE6", "#62C1F5"], accent: "#FFE082", icon: "sun.max.fill" };
  } else if (h >= 17 && h < 21) {
    theme = { name: "sunset", greeting: "Добрый вечер",
      colors: ["#1F1C4D", "#7A2E6B", "#E8655A"], accent: "#FFB86B", icon: "sunset.fill" };
  } else {
    theme = { name: "night", greeting: "Доброй ночи",
      colors: ["#05060F", "#121A3A", "#2B2F6B"], accent: "#B39DFF", icon: "moon.stars.fill" };
  }
  if (h >= 8 && h < 12) theme.greeting = "Доброе утро";
  if (CONFIG.accent) theme.accent = CONFIG.accent;
  return theme;
}

function applyBackground(widget, theme) {
  const g = new LinearGradient();
  g.colors = theme.colors.map((c) => new Color(c));
  g.locations = [0, 0.55, 1];
  g.startPoint = new Point(0, 0);
  g.endPoint = new Point(1, 1);
  widget.backgroundGradient = g;
}

// ═══════════════════════════ ПОГОДА ══════════════════════════════

// WMO weather codes → [описание, символ днём, символ ночью]
const WMO = {
  0: ["Ясно", "sun.max.fill", "moon.stars.fill"],
  1: ["Преимущественно ясно", "sun.min.fill", "moon.fill"],
  2: ["Переменная облачность", "cloud.sun.fill", "cloud.moon.fill"],
  3: ["Пасмурно", "cloud.fill", "cloud.fill"],
  45: ["Туман", "cloud.fog.fill", "cloud.fog.fill"],
  48: ["Изморозь", "cloud.fog.fill", "cloud.fog.fill"],
  51: ["Лёгкая морось", "cloud.drizzle.fill", "cloud.drizzle.fill"],
  53: ["Морось", "cloud.drizzle.fill", "cloud.drizzle.fill"],
  55: ["Сильная морось", "cloud.drizzle.fill", "cloud.drizzle.fill"],
  56: ["Ледяная морось", "cloud.sleet.fill", "cloud.sleet.fill"],
  57: ["Ледяная морось", "cloud.sleet.fill", "cloud.sleet.fill"],
  61: ["Небольшой дождь", "cloud.rain.fill", "cloud.moon.rain.fill"],
  63: ["Дождь", "cloud.rain.fill", "cloud.rain.fill"],
  65: ["Ливень", "cloud.heavyrain.fill", "cloud.heavyrain.fill"],
  66: ["Ледяной дождь", "cloud.sleet.fill", "cloud.sleet.fill"],
  67: ["Ледяной дождь", "cloud.sleet.fill", "cloud.sleet.fill"],
  71: ["Небольшой снег", "cloud.snow.fill", "cloud.snow.fill"],
  73: ["Снег", "cloud.snow.fill", "cloud.snow.fill"],
  75: ["Снегопад", "snowflake", "snowflake"],
  77: ["Снежные зёрна", "snowflake", "snowflake"],
  80: ["Ливни", "cloud.sun.rain.fill", "cloud.moon.rain.fill"],
  81: ["Ливни", "cloud.rain.fill", "cloud.rain.fill"],
  82: ["Сильные ливни", "cloud.heavyrain.fill", "cloud.heavyrain.fill"],
  85: ["Снежные заряды", "cloud.snow.fill", "cloud.snow.fill"],
  86: ["Сильный снег", "cloud.snow.fill", "cloud.snow.fill"],
  95: ["Гроза", "cloud.bolt.rain.fill", "cloud.bolt.rain.fill"],
  96: ["Гроза с градом", "cloud.bolt.rain.fill", "cloud.bolt.rain.fill"],
  99: ["Гроза с градом", "cloud.bolt.rain.fill", "cloud.bolt.rain.fill"],
};

function weatherInfo(code, isDay) {
  const w = WMO[code] || ["—", "questionmark.circle", "questionmark.circle"];
  return { text: w[0], symbol: isDay ? w[1] : w[2] };
}

async function getLocation() {
  try {
    Location.setAccuracyToThreeKilometers();
    const loc = await Location.current();
    let city = null;
    try {
      const geo = await Location.reverseGeocode(loc.latitude, loc.longitude, "ru_RU");
      if (geo && geo.length) city = geo[0].locality || geo[0].subAdministrativeArea || geo[0].name;
    } catch (e) { /* без названия города — не страшно */ }
    const result = { latitude: loc.latitude, longitude: loc.longitude, city: city || "Здесь" };
    cacheWrite("location", result);
    return result;
  } catch (e) {
    console.warn("location failed: " + e);
    return cacheRead("location") || CONFIG.fallbackLocation;
  }
}

async function getWeather(loc) {
  const url = "https://api.open-meteo.com/v1/forecast"
    + `?latitude=${loc.latitude.toFixed(3)}&longitude=${loc.longitude.toFixed(3)}`
    + "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m"
    + "&hourly=temperature_2m,weather_code,is_day,precipitation_probability"
    + "&daily=temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max"
    + `&temperature_unit=${CONFIG.units}&wind_speed_unit=ms&timezone=auto&forecast_days=2`;
  try {
    const req = new Request(url);
    req.timeoutInterval = 12;
    const data = await req.loadJSON();
    if (!data || !data.current) throw new Error("bad response");
    data._fetchedAt = Date.now();
    cacheWrite("weather", data);
    return data;
  } catch (e) {
    console.warn("weather failed: " + e);
    const cached = cacheRead("weather");
    if (cached) cached._stale = true;
    return cached;
  }
}

function parseWeather(data) {
  if (!data) return null;
  const c = data.current;
  const isDay = c.is_day === 1;
  const info = weatherInfo(c.weather_code, isDay);
  const now = new Date();

  // Почасовой прогноз начиная с текущего часа
  const hourly = [];
  const times = data.hourly.time;
  let start = times.findIndex((t) => new Date(t).getTime() > now.getTime() - 3600 * 1000);
  if (start < 0) start = 0;
  for (let i = start; i < times.length && hourly.length < 12; i++) {
    const hd = data.hourly.is_day[i] === 1;
    hourly.push({
      date: new Date(times[i]),
      temp: Math.round(data.hourly.temperature_2m[i]),
      symbol: weatherInfo(data.hourly.weather_code[i], hd).symbol,
      rain: data.hourly.precipitation_probability ? data.hourly.precipitation_probability[i] : null,
    });
  }

  return {
    temp: Math.round(c.temperature_2m),
    feels: Math.round(c.apparent_temperature),
    humidity: Math.round(c.relative_humidity_2m),
    wind: Math.round(c.wind_speed_10m),
    isDay,
    text: info.text,
    symbol: info.symbol,
    max: Math.round(data.daily.temperature_2m_max[0]),
    min: Math.round(data.daily.temperature_2m_min[0]),
    uv: Math.round(data.daily.uv_index_max[0]),
    sunrise: new Date(data.daily.sunrise[0]),
    sunset: new Date(data.daily.sunset[0]),
    hourly,
    stale: !!data._stale,
    fetchedAt: new Date(data._fetchedAt || Date.now()),
  };
}

// ═══════════════════════════ ВРЕМЯ И КОСМОС ══════════════════════

function progress(now) {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  const dayStart = new Date(y, m, d);
  const day = (now - dayStart) / 86400000;

  const dow = (now.getDay() + 6) % 7; // Пн = 0
  const week = (dow + day) / 7;

  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const month = (d - 1 + day) / daysInMonth;

  const yearStart = new Date(y, 0, 1), yearEnd = new Date(y + 1, 0, 1);
  const year = (now - yearStart) / (yearEnd - yearStart);

  return { day, week, month, year };
}

function moonPhase(date) {
  const synodic = 29.53058867;
  const knownNew = Date.UTC(2000, 0, 6, 18, 14); // известное новолуние
  const days = (date.getTime() - knownNew) / 86400000;
  const age = ((days % synodic) + synodic) % synodic;
  const frac = age / synodic;
  const illumination = Math.round((1 - Math.cos(2 * Math.PI * frac)) / 2 * 100);
  const phases = [
    [0.0339, "Новолуние", "moonphase.new.moon"],
    [0.2161, "Растущий серп", "moonphase.waxing.crescent"],
    [0.2839, "Первая четверть", "moonphase.first.quarter"],
    [0.4661, "Растущая Луна", "moonphase.waxing.gibbous"],
    [0.5339, "Полнолуние", "moonphase.full.moon"],
    [0.7161, "Убывающая Луна", "moonphase.waning.gibbous"],
    [0.7839, "Последняя четверть", "moonphase.last.quarter"],
    [0.9661, "Убывающий серп", "moonphase.waning.crescent"],
    [1.0001, "Новолуние", "moonphase.new.moon"],
  ];
  const p = phases.find((x) => frac < x[0]);
  return { name: p[1], symbol: p[2], illumination, age: Math.round(age) };
}

const QUOTES = [
  ["Лучший способ предсказать будущее — создать его.", "Питер Друкер"],
  ["Простота — это высшая степень изощрённости.", "Леонардо да Винчи"],
  ["Делай, что можешь, с тем, что имеешь, там, где ты есть.", "Теодор Рузвельт"],
  ["Счастье — это не что-то готовое. Оно рождается из твоих действий.", "Далай-лама"],
  ["Через тернии к звёздам.", "Сенека"],
  ["Никогда не ошибается тот, кто ничего не делает.", "Теодор Рузвельт"],
  ["Жизнь — это то, что с тобой происходит, пока ты строишь планы.", "Джон Леннон"],
  ["Кто хочет — ищет возможности, кто не хочет — ищет причины.", "Сократ"],
  ["Великие дела нужно совершать, а не обдумывать бесконечно.", "Юлий Цезарь"],
  ["Мы — то, что мы делаем постоянно.", "Аристотель"],
  ["Воображение важнее знания.", "Альберт Эйнштейн"],
  ["Путь в тысячу ли начинается с первого шага.", "Лао-цзы"],
  ["Не важно, как медленно ты идёшь, главное — не останавливаться.", "Конфуций"],
  ["Будь собой. Прочие роли уже заняты.", "Оскар Уайльд"],
  ["Тот, кто имеет «зачем» жить, выдержит почти любое «как».", "Фридрих Ницше"],
  ["Красота спасёт мир.", "Фёдор Достоевский"],
  ["Всё гениальное просто.", "Антон Чехов"],
  ["Чтобы дойти до цели, надо прежде всего идти.", "Оноре де Бальзак"],
  ["Звёзды светят для всех.", "Народная мудрость"],
  ["Успех — это идти от неудачи к неудаче, не теряя энтузиазма.", "Уинстон Черчилль"],
];

function quoteOfDay(date) {
  const dayIndex = Math.floor(new Date(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
  return QUOTES[dayIndex % QUOTES.length];
}

// ═══════════════════════════ РИСОВАНИЕ ═══════════════════════════

/** Кольцо прогресса с подписью внутри. */
function drawRing(percent, { size = 56, width = 6, color = "#FFFFFF", track = "#FFFFFF",
  trackAlpha = 0.18, label = null, sublabel = null, fontSize = null } = {}) {
  const ctx = new DrawContext();
  ctx.size = new Size(size, size);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  const c = size / 2, r = (size - width) / 2;

  // Дорожка
  ctx.setStrokeColor(new Color(track, trackAlpha));
  ctx.setLineWidth(width);
  ctx.strokeEllipse(new Rect(width / 2, width / 2, size - width, size - width));

  // Дуга прогресса (рисуем «бусинами» — даёт скруглённые концы и гладкую дугу)
  const p = clamp(percent, 0, 1);
  const steps = Math.max(2, Math.floor(p * 180));
  ctx.setFillColor(new Color(color));
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (2 * Math.PI * p * i) / steps;
    const x = c + r * Math.cos(a), y = c + r * Math.sin(a);
    ctx.fillEllipse(new Rect(x - width / 2, y - width / 2, width, width));
  }

  // Текст внутри
  if (label) {
    const fs = fontSize || Math.round(size * 0.26);
    ctx.setFont(Font.boldRoundedSystemFont(fs));
    ctx.setTextColor(Color.white());
    ctx.setTextAlignedCenter();
    const yOff = sublabel ? c - fs * 0.85 : c - fs * 0.62;
    ctx.drawTextInRect(label, new Rect(0, yOff, size, fs * 1.3));
    if (sublabel) {
      const sfs = Math.round(fs * 0.55);
      ctx.setFont(Font.mediumRoundedSystemFont(sfs));
      ctx.setTextColor(new Color("#FFFFFF", 0.7));
      ctx.drawTextInRect(sublabel, new Rect(0, yOff + fs * 1.15, size, sfs * 1.4));
    }
  }
  return ctx.getImage();
}

/** Горизонтальная полоса прогресса со скруглёнными краями. */
function drawBar(percent, { width = 120, height = 6, color = "#FFFFFF" } = {}) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  const track = new Path();
  track.addRoundedRect(new Rect(0, 0, width, height), height / 2, height / 2);
  ctx.addPath(track);
  ctx.setFillColor(new Color("#FFFFFF", 0.18));
  ctx.fillPath();

  const w = Math.max(height, width * clamp(percent, 0, 1));
  const bar = new Path();
  bar.addRoundedRect(new Rect(0, 0, w, height), height / 2, height / 2);
  ctx.addPath(bar);
  ctx.setFillColor(new Color(color));
  ctx.fillPath();
  return ctx.getImage();
}

/** Дуга солнца: путь от восхода до заката и текущее положение. */
function drawSunArc(sunrise, sunset, now, { width = 140, height = 46, color = "#FFE082" } = {}) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  const pad = 6, base = height - 4;
  const point = (t) => {
    const x = pad + (width - pad * 2) * t;
    const y = base - (base - pad) * Math.sin(Math.PI * t);
    return new Point(x, y);
  };

  // Горизонт
  ctx.setFillColor(new Color("#FFFFFF", 0.25));
  ctx.fillRect(new Rect(0, base, width, 1));

  // Пунктирная дуга
  ctx.setFillColor(new Color("#FFFFFF", 0.35));
  for (let i = 0; i <= 40; i++) {
    const pt = point(i / 40);
    ctx.fillEllipse(new Rect(pt.x - 1, pt.y - 1, 2, 2));
  }

  const t = (now - sunrise) / (sunset - sunrise);
  if (t >= 0 && t <= 1) {
    // Пройденная часть
    ctx.setFillColor(new Color(color, 0.9));
    const n = Math.floor(t * 60);
    for (let i = 0; i <= n; i++) {
      const pt = point((i / 60));
      ctx.fillEllipse(new Rect(pt.x - 1.5, pt.y - 1.5, 3, 3));
    }
    // Солнце со свечением
    const s = point(t);
    ctx.setFillColor(new Color(color, 0.25));
    ctx.fillEllipse(new Rect(s.x - 8, s.y - 8, 16, 16));
    ctx.setFillColor(new Color(color));
    ctx.fillEllipse(new Rect(s.x - 4.5, s.y - 4.5, 9, 9));
  }
  return ctx.getImage();
}

// ═══════════════════════════ UI-ХЕЛПЕРЫ ══════════════════════════

function text(stack, str, font, { color = Color.white(), opacity = 1, lines = 1, scale = 0.6 } = {}) {
  const t = stack.addText(String(str));
  t.font = font;
  t.textColor = color;
  t.textOpacity = opacity;
  t.lineLimit = lines;
  t.minimumScaleFactor = scale;
  return t;
}

function symbol(stack, name, size, color = Color.white()) {
  const sym = SFSymbol.named(name) || SFSymbol.named("questionmark.circle");
  sym.applyFont(Font.systemFont(size));
  const img = stack.addImage(sym.image);
  img.imageSize = new Size(size, size);
  img.tintColor = color;
  return img;
}

function hstack(parent, { spacing = 0, center = true } = {}) {
  const s = parent.addStack();
  s.layoutHorizontally();
  if (center) s.centerAlignContent();
  s.spacing = spacing;
  return s;
}

function vstack(parent, { spacing = 0 } = {}) {
  const s = parent.addStack();
  s.layoutVertically();
  s.spacing = spacing;
  return s;
}

/** Полупрозрачная «стеклянная» карточка. */
function card(parent, { padding = 10, radius = 14, alpha = 0.14, vertical = true } = {}) {
  const s = parent.addStack();
  if (vertical) s.layoutVertically(); else s.layoutHorizontally();
  s.backgroundColor = new Color("#FFFFFF", alpha);
  s.cornerRadius = radius;
  s.setPadding(padding, padding, padding, padding);
  return s;
}

const deg = (v) => `${v}°`;

function greeting(theme) {
  return CONFIG.name ? `${theme.greeting}, ${CONFIG.name}` : theme.greeting;
}

function dateLine(now) {
  return `${WEEKDAYS[now.getDay()]}, ${now.getDate()} ${MONTHS[now.getMonth()]}`;
}

function batteryInfo() {
  const level = Math.round(Device.batteryLevel() * 100);
  const charging = Device.isCharging();
  let sym = "battery.100";
  if (level < 15) sym = "battery.0";
  else if (level < 40) sym = "battery.25";
  else if (level < 65) sym = "battery.50";
  else if (level < 90) sym = "battery.75";
  if (charging) sym = "battery.100.bolt";
  const color = level < 20 && !charging ? "#FF6B6B" : charging ? "#7CF29A" : "#FFFFFF";
  return { level, charging, sym, color };
}

// ═══════════════════════════ ВИДЖЕТЫ ═════════════════════════════

function buildSmall(w, ctx) {
  const { theme, weather, now, prog } = ctx;
  w.setPadding(14, 14, 14, 14);

  const top = hstack(w);
  text(top, ctx.location.city, Font.semiboldRoundedSystemFont(13), { opacity: 0.9 });
  top.addSpacer();
  symbol(top, theme.icon, 14, new Color(theme.accent));

  w.addSpacer(4);
  if (weather) {
    const row = hstack(w, { spacing: 6 });
    text(row, deg(weather.temp), Font.thinRoundedSystemFont(44));
    row.addSpacer();
    symbol(row, weather.symbol, 28);
    text(w, weather.text, Font.mediumRoundedSystemFont(12), { opacity: 0.85 });
    text(w, `↑${deg(weather.max)}  ↓${deg(weather.min)}`, Font.mediumRoundedSystemFont(11), { opacity: 0.65 });
  } else {
    text(w, "Нет данных", Font.mediumRoundedSystemFont(14), { opacity: 0.7 });
  }

  w.addSpacer();
  const bottom = hstack(w, { spacing: 6 });
  const bat = batteryInfo();
  symbol(bottom, bat.sym, 14, new Color(bat.color));
  text(bottom, `${bat.level}%`, Font.semiboldRoundedSystemFont(11), { opacity: 0.85 });
  bottom.addSpacer();
  bottom.addImage(drawRing(prog.day, { size: 30, width: 3.5, color: theme.accent,
    label: `${Math.round(prog.day * 100)}`, fontSize: 9 })).imageSize = new Size(30, 30);
}

function buildMedium(w, ctx) {
  const { theme, weather, now, prog } = ctx;
  w.setPadding(14, 16, 14, 16);

  const root = hstack(w, { spacing: 14, center: false });

  // Левая колонка: погода
  const left = vstack(root, { spacing: 2 });
  const head = hstack(left, { spacing: 5 });
  symbol(head, "location.fill", 10, new Color("#FFFFFF", 0.8));
  text(head, ctx.location.city, Font.semiboldRoundedSystemFont(13), { opacity: 0.9 });

  if (weather) {
    const tRow = hstack(left, { spacing: 8 });
    text(tRow, deg(weather.temp), Font.thinRoundedSystemFont(46));
    symbol(tRow, weather.symbol, 30);
    text(left, weather.text, Font.mediumRoundedSystemFont(12), { opacity: 0.9 });
    text(left, `Ощущается ${deg(weather.feels)} · ↑${deg(weather.max)} ↓${deg(weather.min)}`,
      Font.regularRoundedSystemFont(10), { opacity: 0.65 });
  } else {
    text(left, "Погода недоступна", Font.mediumRoundedSystemFont(13), { opacity: 0.7 });
  }
  left.addSpacer();
  text(left, `${greeting(theme)} ✨`, Font.semiboldRoundedSystemFont(11), { color: new Color(theme.accent) });

  root.addSpacer();

  // Правая колонка: кольца
  const right = vstack(root, { spacing: 8 });
  const rings1 = hstack(right, { spacing: 8 });
  const rings2 = hstack(right, { spacing: 8 });
  const R = 52;
  const items = [
    [rings1, prog.day, "день", theme.accent],
    [rings1, prog.week, "нед", "#7CF2D6"],
    [rings2, prog.month, "мес", "#FF9EC7"],
    [rings2, prog.year, "год", "#9ECBFF"],
  ];
  for (const [st, v, sub, col] of items) {
    const img = st.addImage(drawRing(v, { size: R, width: 5, color: col,
      label: `${Math.round(v * 100)}%`, sublabel: sub, fontSize: 12 }));
    img.imageSize = new Size(R, R);
  }
}

function buildLarge(w, ctx) {
  const { theme, weather, now, prog, moon, quote } = ctx;
  w.setPadding(16, 16, 16, 16);

  // ── Шапка
  const header = hstack(w);
  const titles = vstack(header, { spacing: 1 });
  text(titles, greeting(theme), Font.boldRoundedSystemFont(20));
  text(titles, dateLine(now), Font.mediumRoundedSystemFont(12), { opacity: 0.75 });
  header.addSpacer();
  const bat = batteryInfo();
  const batStack = hstack(header, { spacing: 4 });
  text(batStack, `${bat.level}%`, Font.semiboldRoundedSystemFont(12), { opacity: 0.85 });
  symbol(batStack, bat.sym, 18, new Color(bat.color));

  w.addSpacer(10);

  // ── Погода + почасовой прогноз
  const wc = card(w, { padding: 12 });
  if (weather) {
    const row = hstack(wc, { spacing: 10 });
    symbol(row, weather.symbol, 34);
    const tcol = vstack(row);
    const tr = hstack(tcol, { spacing: 6 });
    text(tr, deg(weather.temp), Font.lightRoundedSystemFont(32));
    text(tr, weather.text, Font.semiboldRoundedSystemFont(13), { opacity: 0.9 });
    text(tcol, `${ctx.location.city} · ощущается ${deg(weather.feels)} · 💧${weather.humidity}% · 💨${weather.wind} м/с`,
      Font.regularRoundedSystemFont(10), { opacity: 0.7 });
    row.addSpacer();

    wc.addSpacer(8);
    const hr = hstack(wc, { center: false });
    weather.hourly.slice(0, CONFIG.hourlyCount).forEach((h, i) => {
      const col = vstack(hr, { spacing: 3 });
      col.centerAlignContent();
      const label = i === 0 ? "Сейчас" : `${pad(h.date.getHours())}`;
      const l = text(col, label, Font.mediumRoundedSystemFont(10), { opacity: 0.7 });
      const sRow = hstack(col);
      symbol(sRow, h.symbol, 16);
      text(col, deg(h.temp), Font.semiboldRoundedSystemFont(12));
      if (i < CONFIG.hourlyCount - 1) hr.addSpacer();
    });
  } else {
    text(wc, "Погода недоступна — проверьте интернет и геолокацию",
      Font.mediumRoundedSystemFont(12), { opacity: 0.75, lines: 2 });
  }

  w.addSpacer(10);

  // ── Прогресс-бары + солнце/луна
  const mid = hstack(w, { spacing: 10, center: false });

  const bars = card(mid, { padding: 10 });
  bars.spacing = 5;
  const barW = 92;
  const rows = [
    ["День", prog.day, theme.accent],
    ["Неделя", prog.week, "#7CF2D6"],
    ["Месяц", prog.month, "#FF9EC7"],
    [`${now.getFullYear()}`, prog.year, "#9ECBFF"],
  ];
  for (const [name, v, col] of rows) {
    const r = hstack(bars, { spacing: 6 });
    const nameStack = hstack(r);
    nameStack.size = new Size(42, 0);
    text(nameStack, name, Font.mediumRoundedSystemFont(10), { opacity: 0.8 });
    nameStack.addSpacer();
    const img = r.addImage(drawBar(v, { width: barW, height: 6, color: col }));
    img.imageSize = new Size(barW, 6);
    text(r, `${Math.round(v * 100)}%`, Font.semiboldRoundedSystemFont(10), { opacity: 0.9 });
  }

  const sky = card(mid, { padding: 10 });
  sky.spacing = 4;
  if (weather) {
    const arcImg = sky.addImage(drawSunArc(weather.sunrise, weather.sunset, now,
      { width: 110, height: 34, color: theme.accent }));
    arcImg.imageSize = new Size(110, 34);
    const sr = hstack(sky, { spacing: 3 });
    symbol(sr, "sunrise.fill", 10, new Color(theme.accent));
    text(sr, fmtTime(weather.sunrise), Font.mediumRoundedSystemFont(10), { opacity: 0.85 });
    sr.addSpacer();
    symbol(sr, "sunset.fill", 10, new Color(theme.accent));
    text(sr, fmtTime(weather.sunset), Font.mediumRoundedSystemFont(10), { opacity: 0.85 });
  }
  const mr = hstack(sky, { spacing: 4 });
  symbol(mr, moon.symbol, 12, new Color("#F5F3CE"));
  text(mr, `${moon.name} · ${moon.illumination}%`, Font.mediumRoundedSystemFont(10), { opacity: 0.85 });

  w.addSpacer(10);

  // ── Цитата
  const qc = card(w, { padding: 10, alpha: 0.10 });
  text(qc, `«${quote[0]}»`, Font.italicSystemFont(12), { lines: 2, scale: 0.75, opacity: 0.95 });
  qc.addSpacer(2);
  const qa = hstack(qc);
  qa.addSpacer();
  text(qa, `— ${quote[1]}`, Font.mediumRoundedSystemFont(10), { opacity: 0.65 });

  w.addSpacer();

  // ── Футер: живой таймер до Нового года
  const foot = hstack(w, { spacing: 5 });
  symbol(foot, "sparkles", 12, new Color(theme.accent));
  const ny = new Date(now.getFullYear() + 1, 0, 1);
  const daysLeft = Math.ceil((ny - now) / 86400000);
  text(foot, `До Нового года ${daysLeft} ${plural(daysLeft, "день", "дня", "дней")}`,
    Font.semiboldRoundedSystemFont(11), { opacity: 0.9 });
  foot.addSpacer();
  if (daysLeft <= 1) {
    const d = foot.addDate(ny);
    d.applyTimerStyle();
    d.font = Font.boldMonospacedSystemFont(11);
    d.textColor = new Color(theme.accent);
    d.rightAlignText();
  } else if (weather && weather.stale) {
    text(foot, `офлайн · ${fmtTime(weather.fetchedAt)}`, Font.regularRoundedSystemFont(9), { opacity: 0.5 });
  } else {
    text(foot, `обновлено ${fmtTime(now)}`, Font.regularRoundedSystemFont(9), { opacity: 0.5 });
  }
}

function buildExtraLarge(w, ctx) {
  // На iPad: большой + неделя-календарь сверху
  buildLarge(w, ctx);
}

// ── Экран блокировки

function buildAccessoryCircular(w, ctx) {
  const { prog, weather } = ctx;
  w.addAccessoryWidgetBackground = true;
  const img = w.addImage(drawRing(prog.day, { size: 64, width: 6, color: "#FFFFFF", trackAlpha: 0.3,
    label: weather ? deg(weather.temp) : `${Math.round(prog.day * 100)}%`,
    sublabel: weather ? "сейчас" : "дня", fontSize: 18 }));
  img.imageSize = new Size(64, 64);
}

function buildAccessoryRectangular(w, ctx) {
  const { weather, now, prog } = ctx;
  const top = hstack(w, { spacing: 4 });
  if (weather) {
    symbol(top, weather.symbol, 14);
    text(top, `${deg(weather.temp)} ${weather.text}`, Font.semiboldRoundedSystemFont(13));
  } else {
    text(top, dateLine(now), Font.semiboldRoundedSystemFont(13));
  }
  if (weather) text(w, `↑${deg(weather.max)} ↓${deg(weather.min)} · ${ctx.location.city}`,
    Font.regularRoundedSystemFont(11), { opacity: 0.8 });
  w.addSpacer(3);
  const b = w.addImage(drawBar(prog.day, { width: 140, height: 5, color: "#FFFFFF" }));
  b.imageSize = new Size(140, 5);
}

function buildAccessoryInline(w, ctx) {
  const { weather, now } = ctx;
  const s = weather
    ? `${deg(weather.temp)} · ${weather.text}`
    : `${WEEKDAYS_SHORT[now.getDay()]}, ${now.getDate()} ${MONTHS[now.getMonth()]}`;
  text(w, s, Font.mediumSystemFont(12));
}

// ═══════════════════════════ СБОРКА ══════════════════════════════

async function buildContext() {
  const now = new Date();
  const location = await getLocation();
  const raw = await getWeather(location);
  const weather = parseWeather(raw);
  const theme = getTheme(now, weather ? weather.isDay : true);
  return {
    now, location, weather, theme,
    prog: progress(now),
    moon: moonPhase(now),
    quote: quoteOfDay(now),
  };
}

function createWidget(family, ctx) {
  const w = new ListWidget();
  const isAccessory = family.startsWith("accessory");
  if (!isAccessory) applyBackground(w, ctx.theme);

  switch (family) {
    case "small": buildSmall(w, ctx); break;
    case "medium": buildMedium(w, ctx); break;
    case "large": buildLarge(w, ctx); break;
    case "extraLarge": buildExtraLarge(w, ctx); break;
    case "accessoryCircular": buildAccessoryCircular(w, ctx); break;
    case "accessoryRectangular": buildAccessoryRectangular(w, ctx); break;
    case "accessoryInline": buildAccessoryInline(w, ctx); break;
    default: buildMedium(w, ctx);
  }

  w.refreshAfterDate = new Date(Date.now() + CONFIG.refreshMinutes * 60 * 1000);
  w.url = "https://www.windy.com/";
  return w;
}

// ═══════════════════════════ ИНТЕРАКТИВ ══════════════════════════

async function showMenu(ctx) {
  const a = new Alert();
  a.title = "✨ Aurora";
  const w = ctx.weather;
  a.message = w
    ? `${ctx.location.city}: ${deg(w.temp)}, ${w.text}\n${ctx.moon.name} · день прожит на ${Math.round(ctx.prog.day * 100)}%`
    : "Погода пока недоступна";
  const actions = [
    ["Маленький виджет", () => createWidget("small", ctx).presentSmall()],
    ["Средний виджет", () => createWidget("medium", ctx).presentMedium()],
    ["Большой виджет", () => createWidget("large", ctx).presentLarge()],
    ["Подробный отчёт", () => showReport(ctx)],
    ["Очистить кэш", async () => {
      fm.remove(CACHE_DIR);
      const ok = new Alert(); ok.title = "Кэш очищен"; ok.addAction("OK"); await ok.present();
    }],
  ];
  actions.forEach(([t]) => a.addAction(t));
  a.addCancelAction("Закрыть");
  const idx = await a.presentSheet();
  if (idx >= 0) await actions[idx][1]();
}

async function showReport(ctx) {
  const { weather: w, moon, prog, now, location, quote } = ctx;
  const table = new UITable();
  table.showSeparators = true;

  const addRow = (title, value, height = 44) => {
    const r = new UITableRow();
    r.height = height;
    const t = r.addText(title, value);
    t.titleFont = Font.semiboldRoundedSystemFont(15);
    t.subtitleFont = Font.regularRoundedSystemFont(13);
    t.subtitleColor = Color.gray();
    table.addRow(r);
  };
  const header = (title) => {
    const r = new UITableRow();
    r.isHeader = true;
    r.backgroundColor = new Color(ctx.theme.colors[1]);
    const t = r.addText(title);
    t.titleColor = Color.white();
    t.titleFont = Font.boldRoundedSystemFont(17);
    table.addRow(r);
  };

  header(`✨ ${greeting(ctx.theme)}`);
  addRow("📅 Сегодня", dateLine(now));
  if (w) {
    header(`🌤 Погода · ${location.city}`);
    addRow(`${deg(w.temp)} — ${w.text}`, `Ощущается как ${deg(w.feels)}, мин ${deg(w.min)}, макс ${deg(w.max)}`);
    addRow("💧 Влажность / 💨 Ветер", `${w.humidity}% · ${w.wind} м/с · UV ${w.uv}`);
    addRow("🌅 Восход / 🌇 Закат", `${fmtTime(w.sunrise)} / ${fmtTime(w.sunset)}`);
    addRow("⏱ По часам", w.hourly.slice(0, 8).map((h) => `${pad(h.date.getHours())}ч ${deg(h.temp)}`).join("  "), 60);
  }
  header("⏳ Прогресс");
  addRow("День", `${(prog.day * 100).toFixed(1)}%`);
  addRow("Неделя", `${(prog.week * 100).toFixed(1)}%`);
  addRow("Месяц", `${(prog.month * 100).toFixed(1)}%`);
  addRow(`${now.getFullYear()} год`, `${(prog.year * 100).toFixed(2)}%`);
  header("🌙 Луна");
  addRow(moon.name, `Освещённость ${moon.illumination}% · возраст ${moon.age} ${plural(moon.age, "день", "дня", "дней")}`);
  header("💬 Цитата дня");
  addRow(`«${quote[0]}»`, `— ${quote[1]}`, 80);

  await table.present(false);
}

// ═══════════════════════════ ЗАПУСК ══════════════════════════════

const ctx = await buildContext();

if (config.runsInWidget) {
  Script.setWidget(createWidget(config.widgetFamily || "medium", ctx));
} else if (config.runsInAccessoryWidget) {
  Script.setWidget(createWidget(config.widgetFamily || "accessoryRectangular", ctx));
} else {
  await showMenu(ctx);
}

Script.complete();
