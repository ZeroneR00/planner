import type { Changes } from '@/lib/changes';
import type { PlannerData } from '@/lib/types';

// Окошко «✓ Записал»: что именно добавили и как убрать только это

/** Что открыть по «Изменить»: у повтора правят правило. */
export type AddedTarget = { kind: 'task' | 'rule'; id: string };

/** Что добавил addTask: правило или первая из задач — остальные в putTasks лишь сдвинулись в дне. */
export function addedTarget(changes: Changes): AddedTarget | null {
  const rule = changes.putRules?.[0];
  if (rule !== undefined) return { kind: 'rule', id: rule.id };
  const task = changes.putTasks?.[0];
  return task === undefined ? null : { kind: 'task', id: task.id };
}

/**
 * Убрать запись: задачу или правило с этим id и его экземпляры. null — её уже нет.
 * Не invertChanges: он вернул бы старые версии соседних дел, которые за эти секунды могли отметить.
 */
export function removeAdded(data: Pick<PlannerData, 'tasks' | 'rules'>, id: string): Changes | null {
  const removeTasks = data.tasks.filter((t) => t.id === id || t.ruleId === id).map((t) => t.id);
  const removeRules = data.rules.filter((r) => r.id === id).map((r) => r.id);
  return removeTasks.length === 0 && removeRules.length === 0 ? null : { removeTasks, removeRules };
}
