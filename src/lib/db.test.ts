/** @jest-environment node */
import { at } from '@/lib/dates';
import { demoChanges } from '@/lib/demo';
import {
  loadData,
  loadSettings,
  migrate,
  MIGRATIONS,
  photoNames,
  startDay,
  writeChanges,
  writeSettings,
  type BindValue,
  type Db,
} from '@/lib/db';
import { DEFAULT_SETTINGS } from '@/lib/settings';
import type { Env, Rule, Task } from '@/lib/types';

type NodeStatement = {
  run(...p: BindValue[]): unknown;
  all(...p: BindValue[]): unknown[];
  get(...p: BindValue[]): unknown;
};
type NodeDatabase = { exec(sql: string): void; prepare(sql: string): NodeStatement };
// Типов Node в проекте нет (приложение не для Node) — описываем только нужное тесту
// eslint-disable-next-line @typescript-eslint/no-require-imports -- встроенный модуль Node, только в тесте
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => NodeDatabase };

/** Тот же интерфейс Db, что у expo-sqlite, но поверх встроенного в Node SQLite. */
function openTestDb(): Db {
  const db = new DatabaseSync(':memory:');
  return {
    execSync(sql) {
      db.exec(sql);
    },
    runSync(sql, params) {
      return db.prepare(sql).run(...params);
    },
    getAllSync<T>(sql: string, params: BindValue[]) {
      return db.prepare(sql).all(...params) as T[];
    },
    getFirstSync<T>(sql: string, params: BindValue[]) {
      return (db.prepare(sql).get(...params) ?? null) as T | null;
    },
    withTransactionSync(task) {
      db.exec('BEGIN');
      try {
        task();
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

const TODAY = '2026-10-18';
const YESTERDAY = '2026-10-17';
const NOW = '2026-10-18T06:00:00.000Z';
const BEFORE = '2026-10-01T06:00:00.000Z';

function makeEnv(): Env {
  let n = 0;
  return { today: TODAY, now: NOW, makeId: () => `new-${++n}` };
}

function task(overrides: Partial<Task> & { id: string }): Task {
  return {
    title: overrides.id,
    date: TODAY,
    done: false,
    order: 0,
    createdAt: BEFORE,
    updatedAt: BEFORE,
    ...overrides,
  };
}

function rule(overrides: Partial<Rule> & { id: string }): Rule {
  return {
    kind: 'daily',
    title: `правило ${overrides.id}`,
    startDate: '2026-10-01',
    active: true,
    ...overrides,
  } as Rule;
}

function count(db: Db, table: 'tasks' | 'rules'): number {
  return db.getFirstSync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`, [])?.n ?? -1;
}

let db: Db;

beforeEach(() => {
  db = openTestDb();
  migrate(db);
});

describe('migrate', () => {
  it('создаёт схему на пустой базе', () => {
    const fresh = openTestDb();
    expect(migrate(fresh)).toBe(0);
    expect(fresh.getFirstSync<{ user_version: number }>('PRAGMA user_version', [])?.user_version).toBe(
      MIGRATIONS.length,
    );
    const tables = fresh
      .getAllSync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name", [])
      .map((row) => row.name);
    expect(tables).toEqual(['rules', 'settings', 'tasks']);
  });

  it('повторный запуск ничего не делает', () => {
    expect(migrate(db)).toBe(MIGRATIONS.length);
  });

  it('версия 1 → 2: один день недели становится списком дней', () => {
    const old = openTestDb();
    old.execSync(at(MIGRATIONS, 0));
    old.execSync('PRAGMA user_version = 1');
    old.runSync(
      'INSERT INTO rules (id, title, kind, weekday, month_day, start_date, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['w', 'мусор', 'weekly', 2, null, '2026-10-01', 1],
    );
    expect(migrate(old)).toBe(1);
    expect(old.getFirstSync<{ user_version: number }>('PRAGMA user_version', [])?.user_version).toBe(
      MIGRATIONS.length,
    );
    expect(loadData(old, TODAY).rules).toStrictEqual([
      { id: 'w', title: 'мусор', kind: 'weekly', weekdays: [2], startDate: '2026-10-01', active: true },
    ]);
  });

  it('версия 2 → 3: задачи и правила на месте, времени у них нет', () => {
    const old = openTestDb();
    old.execSync(at(MIGRATIONS, 0));
    old.execSync(at(MIGRATIONS, 1));
    old.execSync('PRAGMA user_version = 2');
    old.runSync(
      'INSERT INTO tasks (id, title, date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      ['t', 'созвон', TODAY, BEFORE, BEFORE],
    );
    old.runSync('INSERT INTO rules (id, title, kind, start_date, active) VALUES (?, ?, ?, ?, ?)', [
      'd',
      'зарядка',
      'daily',
      '2026-10-01',
      1,
    ]);
    expect(migrate(old)).toBe(2);
    const data = loadData(old, TODAY);
    expect(data.tasks).toStrictEqual([task({ id: 't', title: 'созвон' })]);
    expect(data.rules).toStrictEqual([rule({ id: 'd', title: 'зарядка' })]);
  });

  it('версия 3 → 4: задачи и правила на месте, фото у них нет', () => {
    const old = openTestDb();
    for (const version of [0, 1, 2]) old.execSync(at(MIGRATIONS, version));
    old.execSync('PRAGMA user_version = 3');
    old.runSync(
      'INSERT INTO tasks (id, title, date, time, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['t', 'созвон', TODAY, '15:00', BEFORE, BEFORE],
    );
    old.runSync('INSERT INTO rules (id, title, kind, start_date, active) VALUES (?, ?, ?, ?, ?)', [
      'd',
      'зарядка',
      'daily',
      '2026-10-01',
      1,
    ]);
    expect(migrate(old)).toBe(3);
    const data = loadData(old, TODAY);
    expect(data.tasks).toStrictEqual([task({ id: 't', title: 'созвон', time: '15:00' })]);
    expect(data.rules).toStrictEqual([rule({ id: 'd', title: 'зарядка' })]);
  });

  it('версия 4 → 5: задачи и правила на месте, настройки по умолчанию', () => {
    const old = openTestDb();
    for (const version of [0, 1, 2, 3]) old.execSync(at(MIGRATIONS, version));
    old.execSync('PRAGMA user_version = 4');
    old.runSync(
      'INSERT INTO tasks (id, title, date, photo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['t', 'созвон', TODAY, 'a.jpg', BEFORE, BEFORE],
    );
    old.runSync('INSERT INTO rules (id, title, kind, start_date, active) VALUES (?, ?, ?, ?, ?)', [
      'd',
      'зарядка',
      'daily',
      '2026-10-01',
      1,
    ]);
    expect(migrate(old)).toBe(4);
    const data = loadData(old, TODAY);
    expect(data.tasks).toStrictEqual([task({ id: 't', title: 'созвон', photo: 'a.jpg' })]);
    expect(data.rules).toStrictEqual([rule({ id: 'd', title: 'зарядка' })]);
    expect(loadSettings(old)).toEqual(DEFAULT_SETTINGS);
  });
});

describe('loadSettings и writeSettings', () => {
  it('новая база — по умолчанию', () => {
    expect(loadSettings(db)).toEqual(DEFAULT_SETTINGS);
  });

  it('записанное читается, повторная запись того же ключа заменяет', () => {
    writeSettings(db, { voiceReplies: false });
    expect(loadSettings(db)).toEqual({ ...DEFAULT_SETTINGS, voiceReplies: false });
    writeSettings(db, { voiceReplies: true });
    expect(loadSettings(db)).toEqual({ ...DEFAULT_SETTINGS, voiceReplies: true });
    expect(db.getAllSync('SELECT * FROM settings', [])).toHaveLength(1);
  });

  it('голос пишется своим ключом', () => {
    writeSettings(db, { voice: 'irina' });
    writeSettings(db, { voice: 'denis' });
    expect(loadSettings(db)).toEqual({ ...DEFAULT_SETTINGS, voice: 'denis' });
    expect(db.getAllSync('SELECT * FROM settings', [])).toHaveLength(1);
  });
});

describe('writeChanges и loadData', () => {
  it('задача после записи и чтения та же; у минимальной нет лишних полей', () => {
    const full = task({
      id: 'full',
      time: '15:00',
      photo: 'p1.jpg',
      done: true,
      doneAt: NOW,
      ruleId: 'r1',
      missedOn: '2026-10-17',
      order: 3,
    });
    const min = task({ id: 'min', date: null });
    writeChanges(db, { putTasks: [full, min] });

    const { tasks } = loadData(db, TODAY);
    expect(tasks).toStrictEqual([full, min]);
    expect(tasks[1]).not.toHaveProperty('time');
    expect(tasks[1]).not.toHaveProperty('photo');
    expect(tasks[1]).not.toHaveProperty('doneAt');
    expect(tasks[1]).not.toHaveProperty('ruleId');
    expect(tasks[1]).not.toHaveProperty('missedOn');
    // Старая колонка ведётся для версии, встроенной в APK
    expect(db.getAllSync('SELECT id, returned FROM tasks ORDER BY id', [])).toEqual([
      { id: 'full', returned: 1 },
      { id: 'min', returned: 0 },
    ]);
  });

  it('правила всех видов после записи и чтения те же', () => {
    const rules = [
      rule({ id: 'd', kind: 'daily' }),
      rule({ id: 'wd', kind: 'weekdays' }),
      rule({ id: 'w', kind: 'weekly', weekdays: [2] }),
      rule({ id: 'w2', kind: 'weekly', weekdays: [3, 4] }),
      rule({ id: 'm', kind: 'monthly', monthDay: 31 }),
      rule({ id: 'y', kind: 'yearly', month: 8, monthDay: 27 }),
      rule({ id: 'i', kind: 'interval', days: 3 }),
      rule({ id: 't', kind: 'daily', time: '07:00' }),
      rule({ id: 'p', kind: 'weekly', weekdays: [1], photo: 'p2.jpg' }),
      rule({ id: 'off', active: false }),
    ];
    writeChanges(db, { putRules: rules });
    const loaded = loadData(db, TODAY).rules;
    expect(loaded).toStrictEqual(rules);
    expect(loaded[0]).not.toHaveProperty('time');
    expect(loaded[0]).not.toHaveProperty('photo');
  });

  it('photoNames видит фото истории и выключенных правил, без повторов', () => {
    writeChanges(db, {
      putTasks: [
        task({ id: 'old', date: YESTERDAY, done: true, doneAt: BEFORE, photo: 'old.jpg' }),
        task({ id: 'inst', ruleId: 'off', photo: 'rule.jpg' }),
        task({ id: 'plain' }),
      ],
      putRules: [rule({ id: 'off', active: false, photo: 'rule.jpg' }), rule({ id: 'd' })],
    });
    expect(photoNames(db)).toEqual(new Set(['old.jpg', 'rule.jpg']));
  });

  it('шаг повтора хранится только у interval', () => {
    writeChanges(db, { putRules: [rule({ id: 'i', kind: 'interval', days: 2 }), rule({ id: 'd' })] });
    const rows = db.getAllSync<{ id: string; every: number | null }>('SELECT id, every FROM rules ORDER BY id', []);
    expect(rows).toEqual([
      { id: 'd', every: null },
      { id: 'i', every: 2 },
    ]);
  });

  it('put существующего id заменяет строку', () => {
    writeChanges(db, { putTasks: [task({ id: 'a' })] });
    const changed = task({ id: 'a', title: 'новое' });
    writeChanges(db, { putTasks: [changed] });

    expect(count(db, 'tasks')).toBe(1);
    expect(loadData(db, TODAY).tasks).toStrictEqual([changed]);
  });

  it('remove удаляет задачи и правила', () => {
    writeChanges(db, { putTasks: [task({ id: 'a' })], putRules: [rule({ id: 'r' })] });
    writeChanges(db, { removeTasks: ['a'], removeRules: ['r'] });

    expect(count(db, 'tasks')).toBe(0);
    expect(count(db, 'rules')).toBe(0);
  });

  it('loadData не грузит только выполненное прошлых дней', () => {
    writeChanges(db, {
      putTasks: [
        task({ id: 'done-yesterday', date: YESTERDAY, done: true, doneAt: BEFORE }),
        task({ id: 'missed-yesterday', date: YESTERDAY }),
        task({ id: 'done-today', done: true, doneAt: NOW }),
        task({ id: 'pocket', date: null }),
        task({ id: 'future', date: '2026-10-25' }),
      ],
    });
    expect(loadData(db, TODAY).tasks.map((t) => t.id)).toEqual([
      'done-today',
      'future',
      'missed-yesterday',
      'pocket',
    ]);
    expect(count(db, 'tasks')).toBe(5);
  });

  it('транзакция: при ошибке не записывается ничего', () => {
    const bad = task({ id: 'bad', title: null as unknown as string });
    expect(() => writeChanges(db, { putTasks: [task({ id: 'good' }), bad] })).toThrow();
    expect(count(db, 'tasks')).toBe(0);
  });

  it('неизвестный вид повтора в базе — ошибка при загрузке', () => {
    db.runSync("INSERT INTO rules (id, title, kind, start_date) VALUES ('y', 'Раз в год', 'yearly', ?)", [
      TODAY,
    ]);
    expect(() => loadData(db, TODAY)).toThrow('yearly');
  });
});

describe('startDay', () => {
  function seed() {
    writeChanges(db, {
      putTasks: [task({ id: 'missed', date: YESTERDAY })],
      putRules: [rule({ id: 'walk', kind: 'daily' })],
    });
  }

  it('несделанное вчерашнее — в Карман, повтор — экземпляр на сегодня, база совпадает с памятью', () => {
    seed();
    const data = startDay(db, makeEnv());

    expect(data.tasks).toStrictEqual([
      task({ id: 'missed', date: null, missedOn: YESTERDAY, updatedAt: NOW }),
      task({ id: 'new-1', title: 'правило walk', ruleId: 'walk', createdAt: NOW, updatedAt: NOW }),
    ]);
    expect(loadData(db, TODAY)).toStrictEqual(data);
  });

  it('второй запуск ничего не меняет', () => {
    seed();
    const first = startDay(db, makeEnv());
    const second = startDay(db, makeEnv());

    expect(second).toStrictEqual(first);
    expect(count(db, 'tasks')).toBe(2);
  });

  it('демо-данные: три правила, «Прогулка» на сегодня, три задачи в Кармане', () => {
    const env = makeEnv();
    writeChanges(db, demoChanges(env));
    const data = startDay(db, env);

    expect(data.rules).toHaveLength(3);
    const walk = data.tasks.find((t) => t.date === TODAY && t.title === 'Прогулка');
    expect(walk?.ruleId).toBeDefined();
    expect(data.tasks.filter((t) => t.date === null)).toHaveLength(3);
  });
});

describe('каждые N часов в базе', () => {
  it('правило с отметкой «Сделано» после записи и чтения то же', () => {
    const water: Rule = {
      kind: 'hourly',
      minutes: 120,
      from: 8,
      to: 22,
      id: 'w',
      title: 'вода',
      startDate: TODAY,
      active: true,
      doneSlot: '2026-10-18T10:00',
    };
    const plain = rule({ id: 'd' });
    writeChanges(db, { putRules: [water, plain] });
    expect(loadData(db, TODAY).rules).toStrictEqual([water, plain]);
  });

  it('на один день — после записи и чтения то же, у обычного флага нет', () => {
    const once: Rule = {
      kind: 'hourly',
      minutes: 60,
      from: 9,
      to: 21,
      oneDay: true,
      id: 'tv',
      title: 'снять телевизор',
      startDate: TODAY,
      active: true,
    };
    const { oneDay: _oneDay, ...plain } = once;
    const water: Rule = { ...plain, id: 'w', title: 'вода' };
    writeChanges(db, { putRules: [once, water] });
    expect(loadData(db, TODAY).rules).toStrictEqual([once, water]);
  });

  it('смена дня убирает вчерашнее «на один день», сегодняшнее и обычное остаются', () => {
    const hourly = (id: string, startDate: string, oneDay: boolean): Rule => ({
      kind: 'hourly',
      minutes: 60,
      from: 9,
      to: 21,
      ...(oneDay ? { oneDay: true } : {}),
      id,
      title: id,
      startDate,
      active: true,
    });
    writeChanges(db, {
      putRules: [hourly('past', YESTERDAY, true), hourly('today', TODAY, true), hourly('water', YESTERDAY, false)],
    });
    const data = startDay(db, makeEnv());
    expect(data.rules.map((r) => r.id).sort()).toEqual(['today', 'water']);
    expect(loadData(db, TODAY).rules.map((r) => r.id).sort()).toEqual(['today', 'water']);
  });

  it('версия 8 → 9: старые правила без флага «на один день»', () => {
    const old = openTestDb();
    for (const version of [0, 1, 2, 3, 4, 5, 6, 7]) old.execSync(at(MIGRATIONS, version));
    old.execSync('PRAGMA user_version = 8');
    const insert = 'INSERT INTO rules (id, title, kind, every, window_from, window_to, start_date, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)';
    old.runSync(insert, ['h', 'вода', 'hourly', 120, 9, 21, '2026-10-01', 1]);
    expect(migrate(old)).toBe(8);
    expect(MIGRATIONS).toHaveLength(9);
    expect(loadData(old, TODAY).rules[0]).not.toHaveProperty('oneDay');
  });

  it('версия 5 → 6: правила на месте', () => {
    const old = openTestDb();
    for (const version of [0, 1, 2, 3, 4]) old.execSync(at(MIGRATIONS, version));
    old.execSync('PRAGMA user_version = 5');
    old.runSync('INSERT INTO rules (id, title, kind, every, start_date, active) VALUES (?, ?, ?, ?, ?, ?)', [
      'i',
      'цветы',
      'interval',
      3,
      '2026-10-01',
      1,
    ]);
    expect(migrate(old)).toBe(5);
    expect(loadData(old, TODAY).rules).toStrictEqual([rule({ id: 'i', title: 'цветы', kind: 'interval', days: 3 })]);
  });

  it('версия 6 → 7: шаг hourly из часов в минуты, у остальных every как был', () => {
    const old = openTestDb();
    for (const version of [0, 1, 2, 3, 4, 5]) old.execSync(at(MIGRATIONS, version));
    old.execSync('PRAGMA user_version = 6');
    const insert = 'INSERT INTO rules (id, title, kind, every, window_from, window_to, start_date, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)';
    old.runSync(insert, ['h', 'вода', 'hourly', 2, 9, 21, '2026-10-01', 1]);
    old.runSync(insert, ['i', 'цветы', 'interval', 3, null, null, '2026-10-01', 1]);
    expect(migrate(old)).toBe(6);
    const rows = old.getAllSync<{ id: string; every: number }>('SELECT id, every FROM rules ORDER BY id', []);
    expect(rows).toEqual([{ id: 'h', every: 120 }, { id: 'i', every: 3 }]);
    expect(loadData(old, TODAY).rules[0]).toMatchObject({ kind: 'hourly', minutes: 120, from: 9, to: 21 });
  });

  it('версия 7 → 8: у старого стикера день до смены дня, у остальных — нет', () => {
    const old = openTestDb();
    for (const version of [0, 1, 2, 3, 4, 5, 6]) old.execSync(at(MIGRATIONS, version));
    old.execSync('PRAGMA user_version = 7');
    const insert = 'INSERT INTO tasks (id, title, date, returned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)';
    // Полдень UTC — 20 ноября в любом поясе от −11 до +11: тест не зависит от пояса машины
    old.runSync(insert, ['s', 'стикер', null, 1, BEFORE, '2026-11-20T12:00:00.000Z']);
    old.runSync(insert, ['t', 'задача', '2026-11-20', 0, BEFORE, '2026-11-20T12:00:00.000Z']);
    expect(migrate(old)).toBe(7);
    const rows = old.getAllSync<{ id: string; missed_on: string | null }>('SELECT id, missed_on FROM tasks ORDER BY id', []);
    expect(rows).toEqual([
      { id: 's', missed_on: '2026-11-19' },
      { id: 't', missed_on: null },
    ]);
  });
});
