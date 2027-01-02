import { useEffect } from 'react';
import { Pressable, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { themedStyles, useTheme } from '@/hooks/use-theme';
import { copy } from '@/lib/copy';
import { circle, pressedOpacity, size, space } from '@/theme';

type Props = {
  held: boolean; // 🎙 держат — зовём смахнуть; палец свободен — ✕ просто нажимают
  drag: SharedValue<number>; // на сколько dp 🎙 смахнули влево
  onPress: () => void;
};

// ✕ ждёт на месте и растёт навстречу 🎙 на столько
const CLOSE_GROW = 0.25;
// Волна: стрелки по очереди загораются и плывут влево, от 🎙 к ✕; круг — за WAVE_MS
const ARROW = 26;
const ARROWS = [0, 1, 2] as const; // 0 — ближняя к ✕
const WAVE_MS = 1200;
const WAVE_STEP = 0.18; // на какую долю круга каждая следующая отстаёт
const WAVE_WIDTH = 0.3; // и сколько загорается и гаснет
const WAVE_SHIFT = 7;
const DIM = 0.25;
const STILL = 0.7; // «уменьшить движение»: стоят ровно
// Вся группа ещё и покачивается туда и обратно
const SWAY = 4;
const SWAY_MS = 900;
// Стрелки проявляются не сразу: при коротком нажатии не должны мелькнуть
const SHOW_DELAY_MS = 150;
const SHOW_MS = 200;
const HIDE_MS = 150;

/**
 * Красная ✕ слева от 🎙 во время диктовки. Держат 🎙 — палец занят: к ✕ бегут стрелки, туда смахивают;
 * чем ближе палец, тем больше ✕ и тем бледнее стрелки. Пишет без рук — стрелок нет, ✕ нажимают.
 */
export function CancelSwipe({ held, drag, onPress }: Props) {
  const { colors } = useTheme();
  const styles = useStyles();
  const reducedMotion = useReducedMotion();
  const wave = useSharedValue(0);
  const sway = useSharedValue(0);
  // Прячем прозрачностью, а не убираем: место стрелок остаётся, и ✕ не прыгает к 🎙
  const shown = useSharedValue(0);

  useEffect(() => {
    shown.set(
      held
        ? withDelay(SHOW_DELAY_MS, withTiming(1, { duration: SHOW_MS }))
        : withTiming(0, { duration: HIDE_MS }),
    );
  }, [shown, held]);

  useEffect(() => {
    if (reducedMotion || !held) return;
    wave.set(withRepeat(withTiming(1, { duration: WAVE_MS, easing: Easing.linear }), -1));
    sway.set(withRepeat(withTiming(1, { duration: SWAY_MS, easing: Easing.inOut(Easing.quad) }), -1, true));
    return () => {
      cancelAnimation(wave);
      cancelAnimation(sway);
    };
  }, [wave, sway, reducedMotion, held]);

  const closeStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + CLOSE_GROW * Math.min(drag.get() / size.swipeCancel, 1) }],
  }));
  const arrowsStyle = useAnimatedStyle(() => ({
    opacity: shown.get() * (1 - Math.min(drag.get() / size.swipeCancel, 1)),
    transform: [{ translateX: -SWAY * sway.get() }],
  }));

  return (
    <View style={styles.row} pointerEvents="box-none">
      <Animated.View style={closeStyle}>
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={copy.voice.cancelLabel}
          style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        >
          <Icon name="close" size={22} color={colors.mark} strokeWidth={2.6} />
        </Pressable>
      </Animated.View>
      <Animated.View style={[styles.arrows, arrowsStyle]}>
        {ARROWS.map((i) => (
          <Arrow key={i} index={i} wave={wave} still={reducedMotion} />
        ))}
      </Animated.View>
    </View>
  );
}

type ArrowProps = { index: number; wave: SharedValue<number>; still: boolean };

function Arrow({ index, wave, still }: ArrowProps) {
  const { colors } = useTheme();
  const styles = useStyles();
  const frame = useAnimatedStyle(() => {
    if (still) return { opacity: STILL, transform: [{ translateX: 0 }] };
    // Ближняя к 🎙 загорается первой
    const p = (wave.get() + 1 - WAVE_STEP * (ARROWS.length - 1 - index)) % 1;
    const lit = Math.max(0, 1 - Math.abs(p - WAVE_WIDTH) / WAVE_WIDTH);
    return { opacity: DIM + (1 - DIM) * lit, transform: [{ translateX: -WAVE_SHIFT * lit }] };
  });
  return (
    <Animated.View style={[index > 0 && styles.nextArrow, frame]}>
      <Icon name="back" size={ARROW} color={colors.text} strokeWidth={2.8} />
    </Animated.View>
  );
}

const useStyles = themedStyles(({ colors }) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[10],
  },
  close: {
    width: size.voiceSide,
    height: size.voiceSide,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: circle,
    backgroundColor: colors.danger,
  },
  arrows: {
    flexDirection: 'row',
    pointerEvents: 'none',
  },
  // У значка по бокам пустота — сдвигаем стрелки друг к другу
  nextArrow: {
    marginLeft: -space[12],
  },
  pressed: {
    opacity: pressedOpacity,
  },
}));
