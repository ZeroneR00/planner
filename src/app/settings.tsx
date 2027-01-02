import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { SettingRow } from '@/components/setting-row';
import { ThemePicker } from '@/components/theme-picker';
import { OwnVoiceNote, VoiceRow } from '@/components/voice-row';
import { playSound, useJarvisVoice } from '@/hooks/use-jarvis-voice';
import { usePlanner } from '@/hooks/use-planner';
import { askNotifications, openReminderSound } from '@/hooks/use-reminders';
import { hush, say, sayWithPhone } from '@/hooks/use-reply';
import { useTheme } from '@/hooks/use-theme';
import { versionText } from '@/hooks/use-version';
import { copy } from '@/lib/copy';
import { SOUNDS, type SoundChoice } from '@/lib/sounds';
import { PHONE_VOICE, VOICES, type VoiceChoice } from '@/lib/voices';
import { pressedOpacity, space, touch } from '@/theme';

export default function SettingsScreen() {
  const { settings, changeSettings } = usePlanner();
  const theme = useTheme();
  const { colors, text } = theme;
  const followPhone = settings.theme === 'system';
  const { states, playSample } = useJarvisVoice();
  const version = versionText();
  // ▶ свой голос — образец лежит в приложении, скачивать не надо; голос телефона говорит сам
  const listen = (id: VoiceChoice) => {
    if (id === PHONE_VOICE) sayWithPhone(copy.reply.sample);
    else playSample(id);
  };
  // Выбрал — сразу слышно, какой голос
  const chooseVoice = (id: VoiceChoice) => {
    if (id !== settings.voice) changeSettings({ voice: id });
    listen(id);
  };
  const listenSound = (sound: SoundChoice) => {
    hush();
    playSound(sound, settings.voice);
  };
  // Выбрал — сразу слышно, как будет звучать напоминание
  const chooseSound = (sound: SoundChoice) => {
    if (sound !== settings.sound) changeSettings({ sound });
    listenSound(sound);
  };
  const toggleReplies = () => {
    const on = !settings.voiceReplies;
    changeSettings({ voiceReplies: on });
    // Включили — сразу слышно, что голос работает
    if (on) say(copy.reply.sample);
    else hush();
  };
  const toggleQuickRow = () => {
    const on = !settings.quickRow;
    changeSettings({ quickRow: on });
    if (on) void askNotifications(settings);
  };
  // Выключили «Как в телефоне» — остаётся тема, что на экране, ничего не мигает
  const toggleFollowPhone = () => changeSettings({ theme: followPhone ? theme.name : 'system' });
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel={copy.settings.back}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <Icon name="back" size={22} color={colors.text} strokeWidth={2.2} />
        </Pressable>
        <Text style={text.screenTitle}>{copy.settings.title}</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.section}>
          <Text style={text.section}>{copy.settings.voice}</Text>
          <SettingRow
            title={copy.settings.replies}
            note={copy.settings.repliesNote}
            value={settings.voiceReplies}
            onPress={toggleReplies}
          />
          <Text style={[text.note, styles.label]}>{copy.settings.voiceList}</Text>
          {VOICES.map(({ id, male }) => (
            <VoiceRow
              key={id}
              name={copy.voices.names[id]}
              note={<OwnVoiceNote male={male} state={states[id]} />}
              selected={id === settings.voice}
              onSelect={() => chooseVoice(id)}
              onListen={() => listen(id)}
            />
          ))}
          <VoiceRow
            name={copy.voices.phone}
            note={copy.voices.phoneNote}
            selected={settings.voice === PHONE_VOICE}
            onSelect={() => chooseVoice(PHONE_VOICE)}
            onListen={() => listen(PHONE_VOICE)}
          />
          <Text style={[text.caption, styles.label]}>{copy.settings.fallbackNote}</Text>
        </View>
        <View style={styles.section}>
          <Text style={text.section}>{copy.settings.quick}</Text>
          <SettingRow
            title={copy.settings.quickRow}
            note={copy.settings.quickRowNote}
            value={settings.quickRow}
            onPress={toggleQuickRow}
          />
        </View>
        <View style={styles.section}>
          <Text style={text.section}>{copy.settings.reminders}</Text>
          <Text style={[text.note, styles.label]}>{copy.settings.soundList}</Text>
          {SOUNDS.map((sound) => (
            <VoiceRow
              key={sound}
              name={copy.sounds.names[sound]}
              note={copy.sounds.notes[sound]}
              selected={sound === settings.sound}
              onSelect={() => chooseSound(sound)}
              onListen={() => listenSound(sound)}
            />
          ))}
          <SettingRow
            title={copy.settings.reminderSound}
            note={copy.settings.inPhone}
            onPress={() => void openReminderSound(settings)}
          />
        </View>
        <View style={styles.section}>
          <Text style={text.section}>{copy.settings.appearance}</Text>
          <SettingRow
            title={copy.settings.followPhone}
            note={copy.settings.followPhoneNote}
            value={followPhone}
            onPress={toggleFollowPhone}
          />
          <View style={styles.themes}>
            <ThemePicker
              active={theme.name}
              followPhone={followPhone}
              onPick={(name) => changeSettings({ theme: name })}
            />
          </View>
        </View>
        {version && <Text style={[text.caption, styles.label]}>{version}</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  header: {
    paddingTop: space[18],
    paddingRight: space[16],
    paddingBottom: space[12],
    paddingLeft: space[6],
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
  },
  back: {
    width: touch,
    height: touch,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    paddingTop: space[4],
    paddingHorizontal: space[16],
    paddingBottom: space[20],
    gap: space[24],
  },
  section: {
    gap: space[8],
  },
  // подписи внутри раздела — на уровне текста строк
  label: {
    paddingTop: space[4],
    paddingHorizontal: space[16],
  },
  themes: {
    paddingTop: space[8],
  },
  pressed: {
    opacity: pressedOpacity,
  },
});
