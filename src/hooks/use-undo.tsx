import { createContext, use, useRef, useState, type ReactNode } from 'react';

import { usePlanner } from '@/hooks/use-planner';
import type { AddedTarget } from '@/lib/added';
import { invertChanges, type Changes } from '@/lib/changes';

// key — номер действия: новая плашка заново запускает таймер, а старый таймер не закроет новую.
// at — когда появилась (Date.now()): по нему отсчёт на любом экране, где плашку показали позже
type Shown = { key: number; at: number };

export type UndoNotice = Shown & { kind: 'undo'; text: string; inverse: Changes };

/** Записали голосом: что, на когда и что открыть по «Изменить». */
export type Added = { title: string; when: string; remindersOff: boolean; target: AddedTarget };
export type AddedNotice = Shown & Added & { kind: 'added' };

type Undo = {
  notice: UndoNotice | AddedNotice | null;
  commit: (changes: Changes, text: string) => void;
  showAdded: (added: Added) => void;
  revert: () => void;
  touch: (key: number) => void; // коснулись окошка — отсчёт сначала, на обоих экранах
  expire: (key: number) => void;
};

const UndoContext = createContext<Undo | null>(null);

/**
 * Одна плашка внизу экрана: «Вернуть» — действие, которое убирает что-то с экрана, можно отменить, —
 * или «✓ Записал» после голоса. Новая заменяет прежнюю.
 */
export function UndoProvider({ children }: { children: ReactNode }) {
  const planner = usePlanner();
  const [notice, setNotice] = useState<UndoNotice | AddedNotice | null>(null);
  const lastKey = useRef(0);

  const next = (): Shown => {
    lastKey.current += 1;
    return { key: lastKey.current, at: Date.now() };
  };

  const value: Undo = {
    notice,
    commit: (changes, text) => {
      const inverse = invertChanges(planner, changes);
      planner.commit(changes);
      setNotice({ ...next(), kind: 'undo', text, inverse });
    },
    showAdded: (added) => setNotice({ ...next(), kind: 'added', ...added }),
    revert: () => {
      if (notice?.kind !== 'undo') return;
      planner.commit(notice.inverse);
      setNotice(null);
    },
    touch: (key) => {
      const at = Date.now();
      setNotice((n) => (n?.key === key ? { ...n, at } : n));
    },
    expire: (key) => setNotice((n) => (n?.key === key ? null : n)),
  };
  return <UndoContext value={value}>{children}</UndoContext>;
}

export function useUndo(): Undo {
  const undo = use(UndoContext);
  if (undo === null) throw new Error('useUndo вне UndoProvider');
  return undo;
}
