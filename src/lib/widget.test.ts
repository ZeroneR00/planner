import { applyChanges } from '@/lib/changes';
import { copy } from '@/lib/copy';
import { rollover, rolloverChanges } from '@/lib/rollover';
import type { PlannerData, Rule, Task } from '@/lib/types';
import {
  argb,
  captureChanges,
  captureResult,
  captureWhen,
  parseWidgetActions,
  parseWidgetCaptures,
  rawCaptureChanges,
  widgetActionChanges,
  widgetData,
  widgetDays,
  type WidgetAction,
  type WidgetCapture,
  type WidgetDay,
} from '@/lib/widget';
import { palettes } from '@/theme';

const TODAY = '2026-10-18'; // воскресенье
const TOMORROW = '2026-10-19'; // понедельник
const NOW = '2026-10-18T09:30:00.000Z';
const BEFORE = '2026-10-01T06:00:00.000Z';
const AT = Date.UTC(2026, 9, 18, 10, 0); // 2026-10-18T10:00:00.000Z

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

function data(tasks: Task[], rules: Rule[] = []): PlannerData {
  return { today: TODAY, tasks, rules };
}

const refs = (day: WidgetDay | undefined) => day?.rows.map((r) => r.ref);

describe('argb', () => {
  it('#RRGGBB — непрозрачный', () => {
    expect(argb('#111316')).toBe(0xff111316 | 0);
  });

  it('#RRGGBBAA — прозрачность переезжает вперёд', () => {
    expect(argb('#FFFFFFD9')).toBe(0xd9ffffff | 0);
    expect(argb('#00000000')).toBe(0);
  });
});

describe('widgetDays: сегодня', () => {
  it('несделанные по порядку, потом сделанные — как в «Сегодня»', () => {
    const [today] = widgetDays(
      data([
        task({ id: 'd', order: 3, done: true }),
        task({ id: 'c', order: 2 }),
        task({ id: 'a', order: 0, done: true }),
        task({ id: 'b', order: 1 }),
        task({ id: 'p', date: null }),
      ]),
      NOW,
    );
    expect(refs(today)).toEqual(['task:b', 'task:c', 'task:a', 'task:d']);
    expect(today?.rows.map((r) => r.done)).toEqual([false, false, true, true]);
  });

  it('экземпляр повтора — rule:<id> и ↻; время без нуля; фото без подписи — «Фото»', () => {
    const [today] = widgetDays(
      data(
        [
          task({ id: 'i', title: 'Зарядка', ruleId: 'r', time: '09:00' }),
          task({ id: 'f', title: '', photo: 'x.jpg', order: 1 }),
        ],
        [rule({ id: 'r', title: 'Зарядка', time: '09:00' })],
      ),
      NOW,
    );
    expect(today?.rows).toEqual([
      { ref: 'rule:r', title: 'Зарядка', time: '9:00', repeat: true, done: false },
      { ref: 'task:f', title: copy.photo.untitled, time: null, repeat: false, done: false },
    ]);
  });

  it('«каждые N часов» не попадает ни в один день', () => {
    const days = widgetDays(data([], [rule({ id: 'h', kind: 'hourly', minutes: 60, from: 9, to: 21 })]), NOW);
    expect(days.every((d) => d.rows.length === 0)).toBe(true);
  });
});

describe('widgetDays: следующие дни', () => {
  it('7 дней подряд с заголовком «вс, 18 октября»', () => {
    const days = widgetDays(data([]), NOW);
    expect(days.map((d) => d.date)).toEqual([
      '2026-10-18',
      '2026-10-19',
      '2026-10-20',
      '2026-10-21',
      '2026-10-22',
      '2026-10-23',
      '2026-10-24',
    ]);
    expect(days[0]?.header).toBe('вс, 18 октября');
  });

  it('завтра: сегодняшнее несделанное уходит, задачи на завтра есть, еженедельный повтор встаёт по времени', () => {
    const days = widgetDays(
      data(
        [
          task({ id: 'old' }),
          task({ id: 't1', date: TOMORROW, time: '10:00', order: 0 }),
          task({ id: 't2', date: TOMORROW, time: '12:00', order: 1 }),
        ],
        [rule({ id: 'w', kind: 'weekly', weekdays: [1], time: '11:00' })],
      ),
      NOW,
    );
    expect(refs(days[0])).toEqual(['task:old']);
    expect(refs(days[1])).toEqual(['task:t1', 'rule:w', 'task:t2']);
    expect(days[1]?.rows[1]?.time).toBe('11:00');
    expect(refs(days[2])).toEqual([]);
  });

  it('ежедневный повтор — в каждом дне, даже если сегодня его уже отметили', () => {
    const days = widgetDays(data([task({ id: 'i', ruleId: 'r', done: true })], [rule({ id: 'r' })]), NOW);
    expect(days.map((d) => d.rows.map((r) => `${r.ref}:${r.done}`))).toEqual([
      ['rule:r:true'],
      ...Array.from({ length: 6 }, () => ['rule:r:false']),
    ]);
  });
});

describe('widgetData', () => {
  it('«Как в телефоне» — светлая День, тёмная Ночь', () => {
    const result = widgetData(data([]), 'system', NOW);
    expect(result.light.bg).toBe(argb(palettes.day.bg));
    expect(result.dark.bg).toBe(argb(palettes.night.bg));
  });

  it('выбранная тема — одна на обе', () => {
    const result = widgetData(data([]), 'voice', NOW);
    expect(result.light).toEqual(result.dark);
    expect(result.light.accent).toBe(argb(palettes.voice.accent));
    expect(result.texts.title).toBe(copy.today.title);
  });
});

describe('widgetActionChanges', () => {
  const action = (overrides: Partial<WidgetAction>): WidgetAction => ({
    ref: 'task:a',
    date: TODAY,
    done: true,
    at: AT,
    ...overrides,
  });

  it('отмечает несделанное, время — момент тапа', () => {
    const changes = widgetActionChanges(data([task({ id: 'a' })]), action({}));
    expect(changes?.putTasks).toEqual([
      task({ id: 'a', done: true, doneAt: '2026-10-18T10:00:00.000Z', updatedAt: '2026-10-18T10:00:00.000Z' }),
    ]);
  });

  it('снимает отметку', () => {
    const changes = widgetActionChanges(
      data([task({ id: 'a', done: true, doneAt: BEFORE })]),
      action({ done: false }),
    );
    expect(changes?.putTasks?.[0]?.done).toBe(false);
    expect(changes?.putTasks?.[0]).not.toHaveProperty('doneAt');
  });

  it('rule:<id> находит экземпляр этого повтора на дату действия', () => {
    const changes = widgetActionChanges(
      data([task({ id: 'old', ruleId: 'r', date: '2026-10-17' }), task({ id: 'i', ruleId: 'r' })]),
      action({ ref: 'rule:r' }),
    );
    expect(changes?.putTasks?.map((t) => t.id)).toEqual(['i']);
  });

  it('дата не совпала, уже в нужном состоянии, неизвестный ref — ничего', () => {
    const d = data([task({ id: 'a' }), task({ id: 'b', done: true })]);
    expect(widgetActionChanges(d, action({ date: TOMORROW }))).toBeNull();
    expect(widgetActionChanges(d, action({ ref: 'task:b' }))).toBeNull();
    expect(widgetActionChanges(d, action({ ref: 'task:x' }))).toBeNull();
    expect(widgetActionChanges(d, action({ ref: 'a' }))).toBeNull();
  });
});

describe('parseWidgetActions', () => {
  it('читает очередь', () => {
    const json = JSON.stringify([{ ref: 'task:a', date: TODAY, done: true, at: AT }]);
    expect(parseWidgetActions(json)).toEqual([{ ref: 'task:a', date: TODAY, done: true, at: AT }]);
  });

  it('битый JSON и неверные записи — пропускаем', () => {
    expect(parseWidgetActions('')).toEqual([]);
    expect(parseWidgetActions('{"ref":1}')).toEqual([]);
    expect(
      parseWidgetActions(JSON.stringify([null, { ref: 'task:a', date: TODAY, done: 'да', at: AT }, 5])),
    ).toEqual([]);
  });
});

describe('запись с рабочего стола', () => {
  const empty: PlannerData = { today: TODAY, tasks: [], rules: [] };

  function capture(text: string, overrides: Partial<WidgetCapture> = {}): WidgetCapture {
    return { id: 'c', text, spoken: true, date: TODAY, time: '10:00', ...overrides };
  }

  function ids() {
    let n = 0;
    return () => `new-${n++}`;
  }

  function add(data: PlannerData, c: WidgetCapture): PlannerData {
    return applyChanges(data, captureChanges(data, c, captureWhen(c), NOW, ids()));
  }

  it('день и время из текста', () => {
    const c = capture('завтра в 9 позвонить маме');
    expect(add(empty, c).tasks).toMatchObject([{ title: 'позвонить маме', date: TOMORROW, time: '09:00' }]);
    expect(captureResult(c, captureWhen(c))).toEqual({ kind: 'added', title: 'позвонить маме', when: 'Завтра в 9' });
  });

  it('без дня — в стикеры', () => {
    const c = capture('купить хлеб');
    expect(add(empty, c).tasks).toMatchObject([{ title: 'купить хлеб', date: null }]);
    expect(captureResult(c, captureWhen(c))).toMatchObject({ when: 'В стикеры' });
  });

  it('повтор — правило и экземпляр на сегодня, смена дня второго не делает', () => {
    const data = add(empty, capture('каждый день зарядка'));
    expect(data.rules).toMatchObject([{ kind: 'daily', title: 'зарядка' }]);
    expect(data.tasks).toHaveLength(1);
    expect(rollover({ ...data, now: NOW, makeId: ids() }).created).toEqual([]);
  });

  it('сказали только день — названия нет, текст ложится стикером как есть', () => {
    const c = capture('завтра');
    expect(captureResult(c, captureWhen(c))).toEqual({ kind: 'noTitle' });
    const raw = applyChanges(empty, rawCaptureChanges(empty, c, NOW, ids()));
    expect(raw.tasks).toMatchObject([{ title: 'завтра', date: null }]);
  });

  it('сказали до полуночи, записали после: «завтра» — уже сегодня, «сегодня» уходит в стикеры', () => {
    const late = { date: '2026-10-17', time: '23:59' };
    let data = add(empty, capture('завтра врач', late));
    data = applyChanges(data, captureChanges(data, capture('сегодня отчёт', late), captureWhen(capture('сегодня отчёт', late)), NOW, () => 'late'));
    data = applyChanges(data, rolloverChanges(rollover({ ...data, now: NOW, makeId: ids() })));
    expect(data.tasks.find((t) => t.title === 'врач')?.date).toBe(TODAY);
    expect(data.tasks.find((t) => t.title === 'отчёт')).toMatchObject({ date: null, missedOn: '2026-10-17' });
  });

  it('очередь: битый JSON, пустой текст и неверные записи — пропускаем', () => {
    const good = capture('хлеб');
    expect(parseWidgetCaptures(JSON.stringify([good, { ...good, text: ' ' }, { id: 1 }, null]))).toEqual([good]);
    expect(parseWidgetCaptures('{')).toEqual([]);
  });
});
