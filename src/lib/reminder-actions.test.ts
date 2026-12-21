import {
  isReminderAction,
  reminderActionChanges,
  snoozeMoment,
  stopOffer,
  type ReminderAction,
} from '@/lib/reminder-actions';
import type { Rule, Task } from '@/lib/types';

const TODAY = '2026-10-18';
const TOMORROW = '2026-10-19';
const BEFORE = '2026-10-01T06:00:00.000Z';
const NOW_ISO = '2026-10-18T07:00:00.000Z';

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
  return { kind: 'daily', title: overrides.id, startDate: '2026-10-01', active: true, time: '19:00', ...overrides } as Rule;
}

function act(id: string, action: ReminderAction, nowTime: string, tasks: Task[], rules: Rule[] = []) {
  return reminderActionChanges({ today: TODAY, tasks, rules }, id, action, nowTime, NOW_ISO);
}

describe('snoozeMoment: сейчас + N, вверх до 5 минут', () => {
  it.each([
    ['10:00', 15, TODAY, '10:15'],
    ['10:02', 15, TODAY, '10:20'],
    ['10:56', 60, TODAY, '12:00'],
    ['23:50', 15, TOMORROW, '00:05'],
    ['23:58', 60, TOMORROW, '01:00'],
  ])('%s + %i мин → %s %s', (time, minutes, date, expected) => {
    expect(snoozeMoment(TODAY, time, minutes)).toEqual({ date, time: expected });
  });
});

describe('isReminderAction', () => {
  it('наши кнопки — да, тап по самому уведомлению — нет', () => {
    expect(isReminderAction('snooze15')).toBe(true);
    expect(isReminderAction('done')).toBe(true);
    expect(isReminderAction('stop')).toBe(true);
    expect(isReminderAction('expo.modules.notifications.actions.DEFAULT')).toBe(false);
  });
});

describe('reminderActionChanges', () => {
  it('«Сделано» — галочка', () => {
    const a = task({ id: 'a', time: '10:00' });
    expect(act('t:a:2026-10-18T10:00', 'done', '10:01', [a])).toEqual({
      putTasks: [{ ...a, done: true, doneAt: NOW_ISO, updatedAt: NOW_ISO }],
    });
  });

  it('«+15 мин» — новое время и место перед более поздней задачей, ниже сдвигаются', () => {
    const a = task({ id: 'a', time: '10:00', order: 0 });
    const b = task({ id: 'b', time: '10:10', order: 1 });
    const c = task({ id: 'c', time: '10:30', order: 2 });
    expect(act('t:a:2026-10-18T10:00', 'snooze15', '10:00', [a, b, c])).toEqual({
      putTasks: [{ ...a, time: '10:15', order: 2, updatedAt: NOW_ISO }, { ...c, order: 3 }],
    });
  });

  it('за полночь — на завтра, без повтора и «вернулась»', () => {
    const a = task({ id: 'a', time: '23:50', ruleId: 'r1', missedOn: '2026-10-17', order: 3 });
    const { missedOn, ruleId, ...rest } = a;
    expect(act('t:a:2026-10-18T23:50', 'snooze15', '23:52', [a], [rule({ id: 'r1' })])).toEqual({
      putTasks: [{ ...rest, date: TOMORROW, time: '00:10', order: 0, updatedAt: NOW_ISO }],
    });
  });

  it('экземпляр повтора по r:-id — сдвигается, повтор остаётся', () => {
    const i = task({ id: 'i', ruleId: 'r1', time: '19:00' });
    expect(act('r:r1:2026-10-18T19:00', 'snooze60', '19:00', [i], [rule({ id: 'r1' })])).toEqual({
      putTasks: [{ ...i, time: '20:00', updatedAt: NOW_ISO }],
    });
  });

  it('устаревшее уведомление — ничего', () => {
    const id = 't:a:2026-10-18T10:00';
    expect(act(id, 'done', '10:01', [task({ id: 'b', time: '10:00' })])).toBeNull(); // задачи нет
    expect(act(id, 'done', '10:01', [task({ id: 'a', time: '10:00', done: true })])).toBeNull(); // уже сделана
    expect(act(id, 'snooze15', '10:01', [task({ id: 'a', time: '10:15' })])).toBeNull(); // время другое
    expect(act('t:a:2026-10-17T10:00', 'done', '10:01', [task({ id: 'a', date: null })])).toBeNull(); // в Стикерах
    expect(act('expo-1', 'done', '10:01', [task({ id: 'a', time: '10:00' })])).toBeNull(); // чужой id
    expect(act('r:r1:2026-10-18T19:00', 'done', '19:00', [], [rule({ id: 'r1' })])).toBeNull(); // нет экземпляра
  });

  it('второе нажатие после «+15 мин» — ничего', () => {
    const a = task({ id: 'a', time: '10:00' });
    const first = act('t:a:2026-10-18T10:00', 'snooze15', '10:00', [a]);
    const moved = [...(first?.putTasks ?? [])];
    expect(act('t:a:2026-10-18T10:00', 'snooze15', '10:00', moved)).toBeNull();
  });
});

describe('reminderActionChanges: каждые N часов', () => {
  const water: Rule = { kind: 'hourly', minutes: 120, from: 9, to: 21, id: 'w', title: 'вода', startDate: '2026-10-01', active: true };

  it('«Сделано» — отметка на этот раз, и с повтора тоже', () => {
    expect(act('h:w:2026-10-18T11:00', 'done', '11:05', [], [water])).toEqual({
      putRules: [{ ...water, doneSlot: '2026-10-18T11:00' }],
    });
    expect(act('h:w:2026-10-18T11:00:n2', 'done', '11:25', [], [water])).toEqual({
      putRules: [{ ...water, doneSlot: '2026-10-18T11:00' }],
    });
  });

  it('«Сделано» на раз с минутами', () => {
    const quarter = { ...water, minutes: 15 };
    expect(act('h:w:2026-10-18T09:15', 'done', '09:16', [], [quarter])).toEqual({
      putRules: [{ ...quarter, doneSlot: '2026-10-18T09:15' }],
    });
  });

  it('повторное нажатие, отложить и остановленное правило — ничего', () => {
    const done = { ...water, doneSlot: '2026-10-18T11:00' };
    expect(act('h:w:2026-10-18T11:00', 'done', '11:05', [], [done])).toBeNull();
    expect(act('h:w:2026-10-18T09:00', 'done', '11:05', [], [done])).toBeNull();
    expect(act('h:w:2026-10-18T11:00', 'snooze15', '11:05', [], [water])).toBeNull();
    expect(act('h:w:2026-10-18T11:00', 'done', '11:05', [], [{ ...water, active: false }])).toBeNull();
  });

  it('на один день: «Сделано» убирает дело целиком', () => {
    const tv: Rule = { ...water, id: 'tv', minutes: 60, oneDay: true, startDate: '2026-10-18' };
    expect(act('h:tv:2026-10-18T11:00', 'done', '11:05', [], [tv])).toEqual({ removeRules: ['tv'] });
    expect(act('h:tv:2026-10-18T11:00', 'done', '11:05', [], [])).toBeNull();
  });

  it('«Убрать навсегда» и «Сделано» на один день — нечего: дела уже нет', () => {
    const tv: Rule = { ...water, id: 'tv', minutes: 60, oneDay: true, startDate: '2026-10-18' };
    expect(act('s:tv:2026-10-18', 'stop', '11:05', [], [])).toBeNull();
    expect(stopOffer({ today: TODAY, tasks: [], rules: [tv] }, 'h:tv:2026-10-18T11:00')).toBeNull();
  });

  it('старый повтор-«донималка» задачи — как основное уведомление', () => {
    const a = task({ id: 'a', time: '15:00' });
    expect(act('t:a:2026-10-18T15:00:n3', 'done', '15:30', [a])).toEqual(act('t:a:2026-10-18T15:00', 'done', '15:30', [a]));
    expect(act('t:a:2026-10-18T15:00:n3', 'done', '15:30', [a])).not.toBeNull();
  });
});

describe('stopOffer: тихая карточка «Убрать навсегда» после «Сделано»', () => {
  const run = rule({ id: 'run', title: 'Бег', time: '07:00' });
  const water: Rule = { kind: 'hourly', minutes: 120, from: 9, to: 21, id: 'w', title: 'Вода', startDate: '2026-10-01', active: true };
  const offer = (id: string, tasks: Task[], rules: Rule[]) => stopOffer({ today: TODAY, tasks, rules }, id);

  it('экземпляр повтора по t: и по r: — «на сегодня всё»', () => {
    const i = task({ id: 'i', ruleId: 'run', time: '07:00', done: true });
    const expected = { id: 's:run:2026-10-18', title: '✓ Бег — на сегодня всё', body: 'Больше не нужно — уберу из повторов' };
    expect(offer('t:i:2026-10-18T07:00', [i], [run])).toEqual(expected);
    expect(offer('r:run:2026-10-18T07:00', [i], [run])).toEqual(expected);
  });

  it('«каждые N часов» — «до следующего раза»', () => {
    expect(offer('h:w:2026-10-18T11:00', [], [{ ...water, doneSlot: '2026-10-18T11:00' }])).toEqual({
      id: 's:w:2026-10-18',
      title: '✓ Вода — до следующего раза',
      body: 'Больше не нужно — уберу из повторов',
    });
  });

  it('обычная задача, остановленное или удалённое правило, чужой id — карточки нет', () => {
    expect(offer('t:a:2026-10-18T10:00', [task({ id: 'a', time: '10:00', done: true })], [])).toBeNull();
    expect(offer('t:i:2026-10-18T07:00', [task({ id: 'i', ruleId: 'run', done: true })], [{ ...run, active: false }])).toBeNull();
    expect(offer('t:i:2026-10-18T07:00', [task({ id: 'i', ruleId: 'run', done: true })], [])).toBeNull();
    expect(offer('expo-1', [], [run])).toBeNull();
  });
});

describe('reminderActionChanges: «Убрать навсегда»', () => {
  const run = rule({ id: 'run', time: '07:00' });

  it('правило выключено, сегодняшний экземпляр остаётся обычной задачей', () => {
    const i = task({ id: 'i', ruleId: 'run', time: '07:00', done: true });
    const { ruleId, ...plain } = i;
    expect(act('s:run:2026-10-18', 'stop', '07:05', [i], [run])).toEqual({
      putRules: [{ ...run, active: false }],
      putTasks: [{ ...plain, updatedAt: NOW_ISO }],
    });
  });

  it('повторное нажатие — ничего', () => {
    expect(act('s:run:2026-10-18', 'stop', '07:05', [], [{ ...run, active: false }])).toBeNull();
  });

  it('«Убрать» на обычном уведомлении и «Сделано» / «+15 мин» на карточке — ничего', () => {
    const i = task({ id: 'i', ruleId: 'run', time: '07:00' });
    expect(act('t:i:2026-10-18T07:00', 'stop', '07:05', [i], [run])).toBeNull();
    expect(act('s:run:2026-10-18', 'done', '07:05', [i], [run])).toBeNull();
    expect(act('s:run:2026-10-18', 'snooze15', '07:05', [i], [run])).toBeNull();
  });
});
