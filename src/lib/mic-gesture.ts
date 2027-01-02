// 🎙 как в Телеграме: держишь — говоришь, отпустил — записано; короткое нажатие — запись без рук

/** Держал дольше — «держал и говорил», короче — просто нажал. */
export const HOLD_MS = 400;
/** Палец отпускают вместе с последним словом — дослушиваем ещё столько. */
export const RELEASE_TAIL_MS = 300;

export type Release = {
  startedNow: boolean; // запись начало это касание, а не прошлое
  heldMs: number;
  swiped: boolean; // держал и смахнул к ✕ или увёл палец с ✓
  listening: boolean; // false — запись закончилась сама, пока держали
};

/** Что делать, когда палец отпустил 🎙: закончить запись, продолжать без рук или ничего. */
export function releaseAction({ startedNow, heldMs, swiped, listening }: Release): 'finish' | 'keep' | 'none' {
  if (swiped || !listening) return 'none';
  return startedNow && heldMs < HOLD_MS ? 'keep' : 'finish';
}
