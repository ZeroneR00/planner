import { HOLD_MS, releaseAction } from '@/lib/mic-gesture';

const held = { startedNow: true, heldMs: HOLD_MS, swiped: false, listening: true };

describe('releaseAction', () => {
  it('держал и отпустил — записать', () => {
    expect(releaseAction(held)).toBe('finish');
    expect(releaseAction({ ...held, heldMs: 5000 })).toBe('finish');
  });

  it('коротко нажал — пишет без рук', () => {
    expect(releaseAction({ ...held, heldMs: HOLD_MS - 1 })).toBe('keep');
  });

  it('второе нажатие (✓) — записать, даже короткое', () => {
    expect(releaseAction({ ...held, startedNow: false, heldMs: 50 })).toBe('finish');
  });

  it('держал и смахнул к ✕ — ничего: запись уже отменена', () => {
    expect(releaseAction({ ...held, swiped: true })).toBe('none');
  });

  it('увёл палец с ✓ — ничего: запись идёт дальше', () => {
    expect(releaseAction({ ...held, startedNow: false, swiped: true })).toBe('none');
  });

  it('запись закончилась сама, пока держали, — ничего', () => {
    expect(releaseAction({ ...held, listening: false })).toBe('none');
    expect(releaseAction({ ...held, startedNow: false, listening: false })).toBe('none');
  });
});
