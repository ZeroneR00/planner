import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { themedStyles, useTheme } from '@/hooks/use-theme';
import { copy } from '@/lib/copy';
import { circle, pressedOpacity, size, space } from '@/theme';

type Props = {
  drag: SharedValue<number>; // на сколько dp 🎙 смахнули в сторону отмены
  onPress: () => void;
  round?: boolean; // «Голос»: круглая × справа от 🎙, а не «‹ Отменить» слева
};

// Стрелка зовёт в сторону отмены: туда и обратно на столько за столько
const SWAY = 6;
const SWAY_MS = 650;
const ROUND_GROW = 0.25;

/**
 * «Отменить» во время диктовки: цель, к которой смахивают 🎙. Стрелка покачивается в нужную сторону;
 * чем ближе палец к отмене, тем краснее. Просто нажать тоже можно.
 */
export function CancelSwipe({ drag, onPress, round = false }: Props) {
  const { colors, text } = useTheme();
  const styles = useStyles();
  const reducedMotion = useReducedMotion();
  const sway = useSharedValue(0);
  const side = round ? 1 : -1;

  useEffect(() => {
    if (reducedMotion) return;
    sway.set(withRepeat(withTiming(1, { duration: SWAY_MS, easing: Easing.inOut(Easing.quad) }), -1, true));
    return () => cancelAnimation(sway);
  }, [sway, reducedMotion]);

  const arrowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: side * SWAY * sway.get() }] }));
  const fillStyle = useAnimatedStyle(() => ({ opacity: Math.min(drag.get() / size.swipeCancel, 1) }));
  // «Отменить» 🎙 толкает перед собой, круглая × ждёт на месте и растёт навстречу
  const bodyStyle = useAnimatedStyle(() => ({
    transform: round
      ? [{ scale: 1 + ROUND_GROW * Math.min(drag.get() / size.swipeCancel, 1) }]
      : [{ translateX: -drag.get() }],
  }));

  return (
    <View>
      {round && (
        <Animated.View style={[styles.roundArrow, arrowStyle]}>
          <Icon name="forward" size={18} color={colors.textSecondary} strokeWidth={2.2} />
        </Animated.View>
      )}
      <Animated.View style={bodyStyle}>
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={copy.voice.cancelLabel}
          style={({ pressed }) => [round ? styles.round : styles.pill, pressed && styles.pressed]}
        >
          <Animated.View style={[styles.fill, fillStyle]} />
          {round ? (
            <Icon name="close" size={20} color={colors.text} />
          ) : (
            <>
              <Animated.View style={arrowStyle}>
                <Icon name="back" size={18} color={colors.text} strokeWidth={2.2} />
              </Animated.View>
              <Text style={[text.buttonSecondary, styles.label]}>{copy.voice.cancel}</Text>
            </>
          )}
        </Pressable>
      </Animated.View>
    </View>
  );
}

const useStyles = themedStyles(({ colors, radius }) => ({
  pill: {
    height: size.button,
    paddingLeft: space[14],
    paddingRight: space[18],
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    backgroundColor: colors.surface,
    overflow: 'hidden',
    elevation: 8,
    shadowColor: colors.shadow,
  },
  round: {
    width: size.voiceSide,
    height: size.voiceSide,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: circle,
    borderWidth: 1,
    borderColor: colors.danger,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  fill: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.danger,
  },
  // Между 🎙 и ×, не сдвигая ни ту, ни другую
  roundArrow: {
    position: 'absolute',
    right: size.voiceSide + space[10],
    top: (size.voiceSide - 18) / 2,
    pointerEvents: 'none',
  },
  // Цвет — явно: в темах с заливкой у стиля кнопки он может быть другим
  label: {
    color: colors.text,
  },
  pressed: {
    opacity: pressedOpacity,
  },
}));
