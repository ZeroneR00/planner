import { addedTarget, removeAdded } from '@/lib/added';
import { applyChanges, invertChanges } from '@/lib/changes';
import type { When } from '@/lib/composer';
import { addTask, toggleDone } from '@/lib/task-actions';
import type { PlannerData, Task } from '@/lib/types';

const TODAY = '2026-10-18'; // воскресенье
const NOW = '2026-10-18T09:30:00.000Z';

function when(overrides: Partial<When>): When {
  return { title: 'новое', date: null, repeat: null, time: null, fromText: false, ...overrides };
}

function neighbour(id: string, time: string, order: number): Task {
  return { id, title: id, date: TODAY, time, done: false, order, createdAt: NOW, updatedAt: NOW };
}

function data(tasks: Task[] = []): PlannerData {
  return { today: TODAY, tasks, rules: [] };
}

function add(before: PlannerData, w: When) {
  let n = 0;
  const changes = addTask(before, w, NOW, () => `new-${n++}`);
  return { changes, after: applyChanges(before, changes), target: addedTarget(changes) };
}

describe('addedTarget и removeAdded', () => {
  it('стикер', () => {
    const { after, target } = add(data(), when({}));
    expect(target).toEqual({ kind: 'task', id: 'new-0' });
    expect(applyChanges(after, removeAdded(after, 'new-0') ?? {}).tasks).toEqual([]);
  });

  it('дело по часам: цель — оно, а не сдвинутые соседи', () => {
    const before = data([neighbour('утро', '08:00', 0), neighbour('вечер', '20:00', 1)]);
    const { changes, target } = add(before, when({ date: TODAY, time: '14:00' }));
    expect(changes.putTasks?.length).toBe(2);
    expect(target).toEqual({ kind: 'task', id: 'new-0' });
  });

  it('соседа успели отметить — «Убрать» отметку не снимает', () => {
    const { after } = add(data([neighbour('вечер', '20:00', 0)]), when({ date: TODAY, time: '14:00' }));
    const evening = after.tasks.find((t) => t.id === 'вечер');
    if (evening === undefined) throw new Error('сосед пропал');
    const marked = applyChanges(after, toggleDone(evening, NOW));
    const removed = applyChanges(marked, removeAdded(marked, 'new-0') ?? {});
    expect(removed.tasks).toMatchObject([{ id: 'вечер', done: true }]);
  });

  it('повтор, который срабатывает сегодня, — правило и экземпляр', () => {
    const { after, target } = add(data(), when({ date: TODAY, repeat: { kind: 'daily' } }));
    expect(after.tasks).toHaveLength(1);
    expect(target).toEqual({ kind: 'rule', id: 'new-0' });
    const changes = removeAdded(after, 'new-0') ?? {};
    const removed = applyChanges(after, changes);
    expect(removed.tasks).toEqual([]);
    expect(removed.rules).toEqual([]);
    // Плашка «Вернуть» возвращает и то и другое
    expect(applyChanges(removed, invertChanges(after, changes))).toEqual(after);
  });

  it('повтор без экземпляра на сегодня', () => {
    const { after, target } = add(data(), when({ date: '2026-10-19', repeat: { kind: 'weekly', weekdays: [1] } }));
    expect(after.tasks).toEqual([]);
    expect(target).toEqual({ kind: 'rule', id: 'new-0' });
    expect(removeAdded(after, 'new-0')).toEqual({ removeTasks: [], removeRules: ['new-0'] });
  });

  it('записи уже нет — нечего убирать', () => {
    expect(removeAdded(data([neighbour('a', '08:00', 0)]), 'x')).toBeNull();
    expect(addedTarget({})).toBeNull();
  });
});
