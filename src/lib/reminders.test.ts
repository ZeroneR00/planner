import {
  HOURLY_CATEGORY,
  HOURLY_MAX_PER_RULE,
  HOURLY_ONCE_CATEGORY,
  MAX_REMINDERS,
  REMINDER_CATEGORY,
  REPEAT_CATEGORY,
  diffReminders,
  parseOfferId,
  parseReminderId,
  planReminders,
  reminderTarget,
  staleShown,
  type Reminder,
} from '@/lib/reminders';
import type { Rule, Task } from '@/lib/types';

const TODAY = '2026-10-18'; // воскресенье
const NOW = { date: TODAY, time: '10:00' };
const BEFORE = '2026-10-01T06:00:00.000Z';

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

type HourlyRule = Extract<Rule, { kind: 'hourly' }>;

function hourlyRule(overrides: Partial<HourlyRule> & { id: string }): HourlyRule {
  return {
    kind: 'hourly',
    minutes: 120,
    from: 9,
    to: 21,
    title: `правило ${overrides.id}`,
    startDate: '2026-10-01',
    active: true,
    ...overrides,
  };
}

function rule(overrides: Partial<Rule> & { id: string }): Rule {
  return {
    kind: 'daily',
    title: `правило ${overrides.id}`,
    startDate: '2026-10-01',
    active: true,
    time: '19:00',
    ...overrides,
  } as Rule;
}

function full(tasks: Task[], rules: Rule[] = [], now = NOW): Reminder[] {
  return planReminders({ tasks, rules }, now);
}

/** Без категории. */
function plan(tasks: Task[], rules: Rule[] = []): Omit<Reminder, 'category'>[] {
  return full(tasks, rules).map(({ category: _category, ...main }) => main);
}

describe('planReminders: задачи', () => {
  it('задача сегодня в 15:00 — одно напоминание', () => {
    expect(plan([task({ id: 'a', title: 'созвон', time: '15:00' })])).toEqual([
      { id: 't:a:2026-10-18T15:00', title: 'созвон', date: TODAY, time: '15:00' },
    ]);
  });

  it('без напоминания: время прошло, сделано, без времени, в стикерах', () => {
    expect(
      plan([
        task({ id: 'past', time: '09:00' }),
        task({ id: 'now', time: '10:00' }),
        task({ id: 'done', time: '15:00', done: true }),
        task({ id: 'plain' }),
        task({ id: 'pocket', date: null }),
      ]),
    ).toEqual([]);
  });

  it('задача через месяц — тоже ставится', () => {
    expect(plan([task({ id: 'doc', date: '2026-11-18', time: '09:00' })]).map((r) => r.id)).toEqual([
      't:doc:2026-11-18T09:00',
    ]);
  });

  it('фото без подписи — напоминание «Фото»', () => {
    expect(plan([task({ id: 'f', title: '', photo: 'a.jpg', time: '15:00' })])[0]?.title).toBe('Фото');
  });
});

describe('planReminders: один раз, без повторов каждые 10 минут', () => {
  it('задача в 15:00 — одно уведомление с кнопками задачи', () => {
    expect(full([task({ id: 'a', time: '15:00' })])).toEqual([
      { id: 't:a:2026-10-18T15:00', title: 'a', date: TODAY, time: '15:00', category: REMINDER_CATEGORY },
    ]);
  });

  it('сделанная — ничего', () => {
    expect(full([task({ id: 'a', time: '15:00', done: true })])).toEqual([]);
  });
});

describe('planReminders: кнопки', () => {
  const category = (tasks: Task[], rules: Rule[] = []) => full(tasks, rules).map((r) => [r.id, r.category]);

  it('задача без повтора — «+15 мин · +1 час · Сделано»', () => {
    expect(category([task({ id: 'a', time: '15:00' })])).toEqual([['t:a:2026-10-18T15:00', REMINDER_CATEGORY]]);
  });

  it('экземпляр повтора и повтор без экземпляра — «Сделано · +15 мин · Убрать»', () => {
    const planned = category([task({ id: 'i', ruleId: 'r1', time: '19:00' })], [rule({ id: 'r1' })]);
    expect(planned.slice(0, 2)).toEqual([
      ['t:i:2026-10-18T19:00', REPEAT_CATEGORY],
      ['r:r1:2026-10-19T19:00', REPEAT_CATEGORY],
    ]);
  });

  it('экземпляр остановленного повтора — как обычная задача', () => {
    const i = task({ id: 'i', ruleId: 'r1', time: '19:00' });
    expect(category([i], [rule({ id: 'r1', active: false })])).toEqual([['t:i:2026-10-18T19:00', REMINDER_CATEGORY]]);
    expect(category([i])).toEqual([['t:i:2026-10-18T19:00', REMINDER_CATEGORY]]);
  });

  it('«каждые N часов» — «Сделано · Убрать», на один день — только «Сделано»', () => {
    expect(category([], [hourlyRule({ id: 'w' })])[0]).toEqual(['h:w:2026-10-18T11:00', HOURLY_CATEGORY]);
    const tv = hourlyRule({ id: 'tv', oneDay: true, startDate: TODAY });
    expect(new Set(full([], [tv]).map((r) => r.category))).toEqual(new Set([HOURLY_ONCE_CATEGORY]));
  });
});

describe('planReminders: каждые N часов', () => {
  const at8 = { date: TODAY, time: '08:00' };

  it('разы на 3 дня, у всех кнопки «Сделано · Убрать», без повторов между ними', () => {
    const planned = full([], [hourlyRule({ id: 'w', title: 'вода' })], at8);
    expect(planned).toHaveLength(21); // 7 раз × 3 дня
    expect(planned[0]).toEqual({
      id: 'h:w:2026-10-18T09:00',
      title: 'вода',
      date: TODAY,
      time: '09:00',
      category: HOURLY_CATEGORY,
    });
    expect(planned.at(-1)?.id).toBe('h:w:2026-10-20T21:00');
    expect(planned.every((r) => r.category === HOURLY_CATEGORY)).toBe(true);
    expect(planned.filter((r) => r.date === TODAY).map((r) => r.time)).toEqual([
      '09:00', '11:00', '13:00', '15:00', '17:00', '19:00', '21:00',
    ]);
  });

  it('прошедшие разы не ставятся', () => {
    const planned = full([], [hourlyRule({ id: 'w' })], { date: TODAY, time: '09:25' });
    expect(planned[0]?.id).toBe('h:w:2026-10-18T11:00');
  });

  it('«Сделано» на раз — его нет', () => {
    const planned = full([], [hourlyRule({ id: 'w', doneSlot: '2026-10-18T09:00' })], at8);
    expect(planned.some((r) => r.id.startsWith('h:w:2026-10-18T09:00'))).toBe(false);
    expect(planned[0]?.id).toBe('h:w:2026-10-18T11:00');
  });

  it('на одно правило — не больше 100', () => {
    const planned = full([], [hourlyRule({ id: 'w', minutes: 15, from: 8, to: 23 })], at8);
    expect(planned).toHaveLength(HOURLY_MAX_PER_RULE);
    expect(planned[0]?.time).toBe('08:15');
  });

  it('startDate в будущем — с него, выключенное — ничего', () => {
    expect(full([], [hourlyRule({ id: 'w', startDate: '2026-10-20' })], at8)[0]?.date).toBe('2026-10-20');
    expect(full([], [hourlyRule({ id: 'w', active: false })], at8)).toEqual([]);
  });

  it('на один день — только в свой день', () => {
    const tomorrow = full([], [hourlyRule({ id: 'w', startDate: '2026-10-19', oneDay: true })], at8);
    expect(new Set(tomorrow.map((r) => r.date))).toEqual(new Set(['2026-10-19']));
    expect(tomorrow).toHaveLength(7);
    const today = full([], [hourlyRule({ id: 'w', startDate: TODAY, oneDay: true })], at8);
    expect(new Set(today.map((r) => r.date))).toEqual(new Set([TODAY]));
  });

  it('на один день, который прошёл, — ничего', () => {
    expect(full([], [hourlyRule({ id: 'w', startDate: '2026-10-17', oneDay: true })], at8)).toEqual([]);
  });
});

describe('planReminders: повторы', () => {
  it('daily 19:00 с несделанным экземпляром сегодня — 1 от задачи и 13 от правила', () => {
    const r = rule({ id: 'r', title: 'зарядка' });
    const instance = task({ id: 'i', title: 'зарядка', ruleId: 'r', time: '19:00' });
    const planned = plan([instance], [r]);
    expect(planned).toHaveLength(14);
    expect(planned[0]).toEqual({ id: 't:i:2026-10-18T19:00', title: 'зарядка', date: TODAY, time: '19:00' });
    expect(planned[1]?.id).toBe('r:r:2026-10-19T19:00');
    expect(planned[13]?.id).toBe('r:r:2026-10-31T19:00');
  });

  it('сделанный экземпляр — сегодня ничего, дальше 13 дней', () => {
    const instance = task({ id: 'i', ruleId: 'r', time: '19:00', done: true });
    const planned = plan([instance], [rule({ id: 'r' })]);
    expect(planned).toHaveLength(13);
    expect(planned.every((r) => r.date > TODAY)).toBe(true);
  });

  it('без экземпляра сегодня правило напоминает и сегодня', () => {
    expect(plan([], [rule({ id: 'r' })])[0]?.id).toBe('r:r:2026-10-18T19:00');
  });

  it('каждый вт — только вторники за 14 дней', () => {
    const planned = plan([], [rule({ id: 'r', kind: 'weekly', weekdays: [2] })]);
    expect(planned.map((r) => r.date)).toEqual(['2026-10-20', '2026-10-27']);
  });

  it('неактивное правило и правило без времени — ничего', () => {
    expect(plan([], [rule({ id: 'off', active: false }), rule({ id: 'plain', time: undefined })])).toEqual([]);
  });

  it('startDate в будущем — с него', () => {
    const planned = plan([], [rule({ id: 'r', startDate: '2026-10-25' })]);
    expect(planned.map((r) => r.date)).toEqual([
      '2026-10-25',
      '2026-10-26',
      '2026-10-27',
      '2026-10-28',
      '2026-10-29',
      '2026-10-30',
      '2026-10-31',
    ]);
  });

  it('ближайшие первыми и не больше MAX_REMINDERS', () => {
    // 15 правил × 14 дней = 210
    const rules = Array.from({ length: 15 }, (_, i) => rule({ id: `r${i}`, time: `${10 + (i % 10)}:${30 + i}` }));
    const planned = full([task({ id: 'soon', time: '10:05' })], rules);
    expect(planned).toHaveLength(MAX_REMINDERS);
    expect(planned[0]?.id).toBe('t:soon:2026-10-18T10:05');
    expect(planned[1]?.time).toBe('10:30');
    const keys = planned.map((r) => `${r.date}T${r.time}`);
    expect(keys).toEqual([...keys].sort());
  });
});

describe('diffReminders', () => {
  const category = REMINDER_CATEGORY;
  const alarmClock = true;
  const channel = 'reminders-soft';
  const a: Reminder = { id: 't:a:2026-10-18T15:00', title: 'созвон', date: TODAY, time: '15:00', category };
  const b: Reminder = { id: 't:b:2026-10-19T09:00', title: 'врач', date: '2026-10-19', time: '09:00', category };

  it('всё совпадает — ничего не делаем', () => {
    expect(
      diffReminders(
        [a, b],
        [
          { id: a.id, title: a.title, category, alarmClock, channel },
          { id: b.id, title: b.title, category, alarmClock, channel },
        ],
        channel,
      ),
    ).toEqual({ cancel: [], schedule: [] });
  });

  it('другой текст — отменить и поставить заново', () => {
    expect(diffReminders([a], [{ id: a.id, title: 'старое', category, alarmClock, channel }], channel)).toEqual({
      cancel: [a.id],
      schedule: [a],
    });
  });

  it('новое — поставить, лишнее — отменить', () => {
    expect(diffReminders([b], [{ id: a.id, title: a.title, category, alarmClock, channel }], channel)).toEqual({
      cancel: [a.id],
      schedule: [b],
    });
  });

  it('другие кнопки — переставить', () => {
    const h: Reminder = { ...a, id: 'h:w:2026-10-18T15:00', category: HOURLY_CATEGORY };
    expect(diffReminders([h], [{ id: h.id, title: h.title, category, alarmClock, channel }], channel)).toEqual({
      cancel: [h.id],
      schedule: [h],
    });
    expect(diffReminders([h], [{ id: h.id, title: h.title, category: HOURLY_CATEGORY, alarmClock, channel }], channel)).toEqual({
      cancel: [],
      schedule: [],
    });
  });

  it('поставлено без кнопок — переставить', () => {
    expect(diffReminders([a], [{ id: a.id, title: a.title, category: null, alarmClock, channel }], channel)).toEqual({
      cancel: [a.id],
      schedule: [a],
    });
  });

  it('поставлено обычным способом, не будильником — переставить один раз', () => {
    expect(diffReminders([a], [{ id: a.id, title: a.title, category, alarmClock: false, channel }], channel)).toEqual({
      cancel: [a.id],
      schedule: [a],
    });
    expect(diffReminders([a], [{ id: a.id, title: a.title, category, alarmClock: true, channel }], channel)).toEqual({
      cancel: [],
      schedule: [],
    });
  });

  it('сменили звук — переставить всё', () => {
    const old = { id: a.id, title: a.title, category, alarmClock, channel: 'reminders' };
    expect(diffReminders([a], [old], channel)).toEqual({ cancel: [a.id], schedule: [a] });
    expect(diffReminders([a], [{ ...old, channel: null }], channel)).toEqual({ cancel: [a.id], schedule: [a] });
  });
});

describe('parseReminderId', () => {
  it('время с «:» не мешает', () => {
    expect(parseReminderId('t:a:2026-10-18T15:00')).toEqual({ kind: 't', id: 'a', date: TODAY, time: '15:00' });
    expect(parseReminderId('r:r1:2026-10-19T09:30')).toEqual({ kind: 'r', id: 'r1', date: '2026-10-19', time: '09:30' });
  });

  it('старый повтор-«донималка» и «каждые N часов» — время основное', () => {
    expect(parseReminderId('t:a:2026-10-18T15:00:n3')).toEqual({ kind: 't', id: 'a', date: TODAY, time: '15:00' });
    expect(parseReminderId('h:w:2026-10-18T11:00:n1')).toEqual({ kind: 'h', id: 'w', date: TODAY, time: '11:00' });
    expect(parseReminderId('h:w:2026-10-18T09:15')).toEqual({ kind: 'h', id: 'w', date: TODAY, time: '09:15' });
  });

  it('чужой id — null', () => {
    expect(parseReminderId('t:a:2026-10-18T15:00:n')).toBeNull();
    expect(parseReminderId('expo-123')).toBeNull();
    expect(parseReminderId('t:a')).toBeNull();
    expect(parseReminderId('t:a:2026-10-18T15:00:00')).toBeNull();
  });
});

describe('staleShown: что убрать из шторки', () => {
  const stale = (ids: string[], tasks: Task[], rules: Rule[] = [], now = NOW) =>
    staleShown(ids, { tasks, rules }, now);

  it('задача как была — остаётся', () => {
    expect(stale(['t:a:2026-10-18T15:00'], [task({ id: 'a', time: '15:00' })])).toEqual([]);
  });

  it('сделана, удалена, время другое, перенесена на другой день — убрать', () => {
    expect(stale(['t:a:2026-10-18T15:00'], [task({ id: 'a', time: '15:00', done: true })])).toHaveLength(1);
    expect(stale(['t:a:2026-10-18T15:00'], [])).toHaveLength(1);
    expect(stale(['t:a:2026-10-18T15:00'], [task({ id: 'a', time: '15:15' })])).toHaveLength(1);
    expect(stale(['t:a:2026-10-18T15:00'], [task({ id: 'a', date: '2026-10-19', time: '15:00' })])).toHaveLength(1);
    expect(stale(['t:a:2026-10-17T15:00'], [task({ id: 'a', date: null })])).toHaveLength(1); // ушла в Стикеры
  });

  it('повтор без экземпляра: правило напоминает — остаётся, остановлено или время другое — убрать', () => {
    const id = 'r:r1:2026-10-18T19:00';
    expect(stale([id], [], [rule({ id: 'r1' })])).toEqual([]);
    expect(stale([id], [], [rule({ id: 'r1', active: false })])).toEqual([id]);
    expect(stale([id], [], [rule({ id: 'r1', time: '20:00' })])).toEqual([id]);
  });

  it('экземпляр повтора сделан — убрать', () => {
    const id = 'r:r1:2026-10-18T19:00';
    expect(stale([id], [task({ id: 'i', ruleId: 'r1', time: '19:00', done: true })], [rule({ id: 'r1' })])).toEqual([
      id,
    ]);
  });

  it('старый повтор-«донималка» задачи — как основное: сделана — убрать', () => {
    expect(stale(['t:a:2026-10-18T15:00:n2'], [task({ id: 'a', time: '15:00' })])).toEqual([]);
    expect(stale(['t:a:2026-10-18T15:00:n2'], [task({ id: 'a', time: '15:00', done: true })])).toHaveLength(1);
  });

  it('«каждые N часов»: живо до следующего раза, «Сделано» и остановка убирают', () => {
    const water = hourlyRule({ id: 'w' });
    const id = 'h:w:2026-10-18T09:00:n1';
    const at = (time: string, date = TODAY) => ({ date, time });
    expect(stale([id], [], [water], at('10:59'))).toEqual([]);
    expect(stale([id], [], [water], at('11:00'))).toEqual([id]);
    expect(stale([id], [], [{ ...water, doneSlot: '2026-10-18T09:00' }], at('09:30'))).toEqual([id]);
    expect(stale([id], [], [{ ...water, active: false }], at('09:30'))).toEqual([id]);
    // Раза больше нет в расписании
    expect(stale(['h:w:2026-10-18T11:00'], [], [{ ...water, minutes: 180 }], at('11:30'))).toEqual([
      'h:w:2026-10-18T11:00',
    ]);
    // Раз с минутами
    const quarter = { ...water, minutes: 15 };
    expect(stale(['h:w:2026-10-18T09:15'], [], [quarter], at('09:20'))).toEqual([]);
    expect(stale(['h:w:2026-10-18T09:15'], [], [quarter], at('09:30'))).toEqual(['h:w:2026-10-18T09:15']);
    // Последний за день живёт до первого раза завтра
    expect(stale(['h:w:2026-10-18T21:00'], [], [water], at('08:00', '2026-10-19'))).toEqual([]);
    expect(stale(['h:w:2026-10-18T21:00'], [], [water], at('09:00', '2026-10-19'))).toHaveLength(1);
  });

  it('чужой id — не трогаем', () => {
    expect(stale(['expo-123'], [])).toEqual([]);
  });

  it('«каждые N часов» после «Сделано» — до конца дня всё уходит, завтра снова', () => {
    const water = hourlyRule({ id: 'w', doneSlot: '2026-10-18T21:00' });
    expect(stale(['h:w:2026-10-18T09:00', 'h:w:2026-10-18T21:00'], [], [water], { date: TODAY, time: '09:30' })).toHaveLength(2);
    expect(stale(['h:w:2026-10-19T09:00'], [], [water], { date: '2026-10-19', time: '09:30' })).toEqual([]);
  });

  it('старая карточка «Убрать навсегда» уходит всегда', () => {
    const id = 's:r1:2026-10-18';
    expect(stale([id], [], [rule({ id: 'r1' })])).toEqual([id]);
    expect(stale([id], [], [hourlyRule({ id: 'r1' })])).toEqual([id]);
    expect(stale([id], [], [])).toEqual([id]);
  });
});

describe('parseOfferId: старые карточки', () => {
  it('разбирает id карточки', () => {
    expect(parseOfferId('s:r1:2026-10-18')).toEqual({ ruleId: 'r1', date: TODAY });
  });

  it('напоминания и чужие id — не карточка, и карточка — не напоминание', () => {
    expect(parseOfferId('t:a:2026-10-18T15:00')).toBeNull();
    expect(parseOfferId('s:r1')).toBeNull();
    expect(parseOfferId('expo-123')).toBeNull();
    expect(parseReminderId('s:r1:2026-10-18')).toBeNull();
  });
});

describe('reminderTarget: куда ведёт тап по уведомлению', () => {
  const target = (id: string, tasks: Task[], rules: Rule[] = []) =>
    reminderTarget(id, { tasks, rules, today: TODAY });

  it('задача сегодня — «Сегодня», сделанная тоже', () => {
    expect(target('t:a:2026-10-18T15:00', [task({ id: 'a', time: '15:00' })])).toEqual({ screen: 'today', id: 'a' });
    expect(target('t:a:2026-10-18T15:00', [task({ id: 'a', done: true })])).toEqual({ screen: 'today', id: 'a' });
  });

  it('уехала в стикеры — «Сегодня», а сделанный стикер нигде не виден', () => {
    expect(target('t:a:2026-10-17T15:00', [task({ id: 'a', date: null })])).toEqual({ screen: 'today', id: 'a' });
    expect(target('t:a:2026-10-17T15:00', [task({ id: 'a', date: null, done: true })])).toBeNull();
  });

  it('перенесли на завтра — «Впереди», сделанная будущая не видна', () => {
    expect(target('t:a:2026-10-18T15:00', [task({ id: 'a', date: '2026-10-19' })])).toEqual({
      screen: 'ahead',
      id: 'a',
    });
    expect(target('t:a:2026-10-18T15:00', [task({ id: 'a', date: '2026-10-19', done: true })])).toBeNull();
  });

  it('удалённая и вчерашняя — некуда вести', () => {
    expect(target('t:a:2026-10-18T15:00', [task({ id: 'b' })])).toBeNull();
    expect(target('t:a:2026-10-17T15:00', [task({ id: 'a', date: '2026-10-17', done: true })])).toBeNull();
  });

  it('повтор с экземпляром на эту дату — сам экземпляр', () => {
    const tasks = [task({ id: 'old', ruleId: 'r1', date: '2026-10-17', done: true }), task({ id: 'x', ruleId: 'r1' })];
    expect(target('r:r1:2026-10-18T19:00', tasks, [rule({ id: 'r1' })])).toEqual({ screen: 'today', id: 'x' });
  });

  it('повтор без экземпляра — правило во «Впереди», остановленное — некуда', () => {
    expect(target('r:r1:2026-10-18T19:00', [], [rule({ id: 'r1' })])).toEqual({ screen: 'ahead', id: 'r1' });
    expect(target('r:r1:2026-10-18T19:00', [], [rule({ id: 'r1', active: false })])).toBeNull();
  });

  it('«каждые N часов» — правило во «Впереди»', () => {
    expect(target('h:w:2026-10-18T11:00:n2', [], [hourlyRule({ id: 'w' })])).toEqual({ screen: 'ahead', id: 'w' });
    expect(target('h:w:2026-10-18T11:00', [], [hourlyRule({ id: 'w', active: false })])).toBeNull();
  });

  it('старая карточка «Убрать навсегда» — просто открыть приложение', () => {
    expect(target('s:r1:2026-10-18', [], [rule({ id: 'r1' })])).toBeNull();
  });

  it('чужой id — некуда', () => {
    expect(target('expo-123', [task({ id: 'a' })])).toBeNull();
    expect(target('t:a', [task({ id: 'a' })])).toBeNull();
  });
});
