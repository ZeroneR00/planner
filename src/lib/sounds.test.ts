import { isSoundChoice, soundChannel, soundFile } from '@/lib/sounds';
import { PHONE_VOICE } from '@/lib/voices';

describe('звуки напоминаний', () => {
  it('сигнал — от голоса не зависит', () => {
    expect(soundFile('soft', 'ruslan')).toBe('jarvis_sound_soft');
    expect(soundChannel('soft', 'irina')).toBe('reminders-soft');
  });

  it('фраза — выбранным голосом, у голоса телефона — Руслан', () => {
    expect(soundFile('voice', 'irina')).toBe('jarvis_sound_voice_irina');
    expect(soundChannel('voice', 'irina')).toBe('reminders-voice-irina');
    expect(soundFile('voice', PHONE_VOICE)).toBe('jarvis_sound_voice_ruslan');
    expect(soundChannel('voice', PHONE_VOICE)).toBe('reminders-voice-ruslan');
  });

  it('звук телефона — прежняя категория без файла', () => {
    expect(soundFile('phone', 'ruslan')).toBeNull();
    expect(soundChannel('phone', 'ruslan')).toBe('reminders');
  });

  it('isSoundChoice', () => {
    expect(isSoundChoice('bell')).toBe(true);
    expect(isSoundChoice('siren')).toBe(false);
  });
});
