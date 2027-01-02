import { useEffect, useEffectEvent } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { themedStyles, useTheme } from '@/hooks/use-theme';
import type { AddedNotice } from '@/hooks/use-undo';
import { copy } from '@/lib/copy';
import { pressedOpacity, space, touch } from '@/theme';

// Те же числа — у окошка на рабочем столе, CaptureActivity.kt
const CARD_CLEAR_MS = 3500; // видно чётко
const CARD_FADE_MS = 2000; // медленно тает до CARD_DIM
const CARD_OUT_MS = 150; // и резко исчезает
const CARD_DIM = 0.35;

type Props = {
  notice: AddedNotice;
  onTouch: () => void; // коснулись — снова чётко, отсчёт сначала
  onEdit: () => void;
  onRemove: () => void;
  onClose: () => void;
};

/** Окошко «✓ Записал» после голоса: что и на когда Джарвис понял, «Изменить», «Убрать», ✕. */
export function AddedCard({ notice, onTouch, onEdit, onRemove, onClose }: Props) {
  const { colors, text } = useTheme();
  const styles = useStyles();
  const opacity = useSharedValue(1);
  const expire = useEffectEvent(onClose);

  // Отсчёт от времени показа, как у плашки «Вернуть»: окошко — одно на оба экрана
  useEffect(() => {
    const elapsed = Date.now() - notice.at;
    const fade = Math.min(Math.max(CARD_CLEAR_MS + CARD_FADE_MS - elapsed, 0), CARD_FADE_MS);
    opacity.set(CARD_DIM + (1 - CARD_DIM) * (fade / CARD_FADE_MS));
    opacity.set(
      withSequence(
        withDelay(
          Math.max(CARD_CLEAR_MS - elapsed, 0),
          withTiming(CARD_DIM, { duration: fade, easing: Easing.linear }),
        ),
        withTiming(0, { duration: CARD_OUT_MS }),
      ),
    );
    const done = setTimeout(expire, Math.max(CARD_CLEAR_MS + CARD_FADE_MS + CARD_OUT_MS - elapsed, 0));
    return () => clearTimeout(done);
  }, [opacity, notice.at]);

  const fadeStyle = useAnimatedStyle(() => ({ opacity: opacity.get() }));

  return (
    // Появление и таяние — на разных View, как у плашки «Вернуть»
    <Animated.View entering={FadeInDown.duration(250)}>
      <Animated.View style={[styles.card, fadeStyle]} onTouchStart={onTouch}>
        <View style={styles.head} accessibilityLiveRegion="polite">
          <Icon name="check" size={20} color={colors.accent} strokeWidth={2.8} />
          <Text style={[text.buttonSecondary, styles.saved]}>{copy.added.saved}</Text>
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel={copy.added.close}
            style={({ pressed }) => [styles.close, pressed && styles.pressed]}
          >
            <Icon name="close" size={20} color={colors.textSecondary} />
          </Pressable>
        </View>
        <Text style={text.body} numberOfLines={2}>
          {notice.title}
        </Text>
        <Text style={text.hint}>{notice.when}</Text>
        {notice.remindersOff && <Text style={[text.hint, styles.warning]}>{copy.composer.remindersOff}</Text>}
        <View style={styles.buttons}>
          <Pressable
            onPress={onEdit}
            accessibilityRole="button"
            accessibilityLabel={copy.a11y.edit(notice.title)}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={text.action}>{copy.added.edit}</Text>
          </Pressable>
          <Pressable
            onPress={onRemove}
            accessibilityRole="button"
            accessibilityLabel={copy.a11y.remove(notice.title)}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={text.label}>{copy.added.remove}</Text>
          </Pressable>
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const useStyles = themedStyles(({ colors, radius }) => ({
  card: {
    paddingTop: space[4],
    paddingHorizontal: space[16],
    paddingBottom: space[4],
    borderRadius: radius.panel,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    backgroundColor: colors.surface,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
  },
  saved: {
    flex: 1,
    color: colors.accent,
  },
  // Значок ✕ — у правого края текста, зона нажатия шире
  close: {
    width: touch,
    height: touch,
    marginRight: -space[12],
    alignItems: 'center',
    justifyContent: 'center',
  },
  warning: {
    color: colors.warning,
  },
  buttons: {
    flexDirection: 'row',
    gap: space[24],
  },
  button: {
    minWidth: touch,
    height: touch,
    justifyContent: 'center',
  },
  pressed: {
    opacity: pressedOpacity,
  },
}));
