// Звуки напоминаний: файлы — в res/raw модуля jarvis-voice, сигналы делает scripts/make-sounds.py

import { PHONE_VOICE, type VoiceChoice, type VoiceId } from '@/lib/voices';

/** voice — фраза «Сэр, напоминаю» выбранным голосом; phone — системный звук. */
export type SoundChoice = 'soft' | 'bright' | 'drop' | 'bell' | 'voice' | 'phone';

/** Порядок — как в списке настроек. */
export const SOUNDS: readonly SoundChoice[] = ['soft', 'bright', 'drop', 'bell', 'voice', 'phone'];

export const DEFAULT_SOUND: SoundChoice = 'soft';

// У голоса телефона записанной фразы нет — её говорит Руслан
const PHRASE_FALLBACK: VoiceId = 'ruslan';

export function isSoundChoice(value: string): value is SoundChoice {
  return SOUNDS.some((sound) => sound === value);
}

function variant(sound: Exclude<SoundChoice, 'phone'>, voice: VoiceChoice): { sound: string; voice: VoiceId | null } {
  if (sound !== 'voice') return { sound, voice: null };
  return { sound, voice: voice === PHONE_VOICE ? PHRASE_FALLBACK : voice };
}

/** Имя файла без расширения; null — звук телефона. */
export function soundFile(sound: SoundChoice, voice: VoiceChoice): string | null {
  if (sound === 'phone') return null;
  const v = variant(sound, voice);
  return ['jarvis_sound', v.sound, v.voice].filter((part) => part !== null).join('_');
}

/**
 * Категория уведомлений Android. Звук созданной категории поменять нельзя, поэтому на каждый звук — своя.
 * У звука телефона — та, что была до выбора звука: в ней могут быть настройки человека.
 */
export function soundChannel(sound: SoundChoice, voice: VoiceChoice): string {
  if (sound === 'phone') return 'reminders';
  const v = variant(sound, voice);
  return ['reminders', v.sound, v.voice].filter((part) => part !== null).join('-');
}
