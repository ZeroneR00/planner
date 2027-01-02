import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, type GestureResponderEvent } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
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
import { releaseAction } from '@/lib/mic-gesture';
import { circle, pressedOpacity, size, touch } from '@/theme';

type Props = {
  listening: boolean;
  held: boolean; // держат: отпустит — запишется; иначе на кнопке ✓
  level: SharedValue<number>;
  onPress: () => void; // начать или закончить
  onHold: (on: boolean) => void; // палец лёг и начал запись / отпустил, а запись идёт дальше
  onRelease: () => void; // держал и отпустил или нажал ✓ — записать
  onCancel: () => void; // смахнули к ✕
  drag: SharedValue<number>; // на сколько dp смахнули влево — по нему растёт ✕
  big?: boolean; // «Голос»: большая по центру нижней панели, а не «в воздухе»
};

// Пока слушает: ореол вырастает на самом громком звуке на столько, кнопка — на столько.
// Громкость приходит раз в 100 мс — сглаживаем
const RING_PULSE = 0.55;
const BODY_PULSE = 0.08;
const PULSE_MS = 100;
// Тап — кнопка за столько вырастает до size.voiceListening (большая — до voiceBigListening)
const GROW_MS = 220;
// Отпустил, не дотянув до отмены, или отменил — кнопка возвращается на место
const RETURN_MS = 180;
// Пока ждёт: три кольца по очереди расходятся за WAVE_MS и тают — в любой теме.
// Большая 🎙 «Голоса» — до 2,4 кнопки; «в воздухе» — до 2: в углу кольца не уходят за край экрана и под поле
const WAVE_MS = 3000;
const WAVE_REACH = 1.4;
const WAVE_REACH_FLOATING = 1;
const WAVE_OPACITY = 0.45;
// phase — на какую долю круга кольцо отстаёт; still — где оно стоит при «уменьшить движение», как на холсте:
// reach — доля пути до края (у большой 🎙 это 1,4 / 1,87 / 2,4 кнопки)
const WAVES = [
  { phase: 0, still: { reach: 0.29, opacity: 0.45 } },
  { phase: 1 / 3, still: { reach: 0.62, opacity: 0.22 } },
  { phase: 2 / 3, still: { reach: 1, opacity: 0.09 } },
] as const;

/**
 * Кнопка диктовки «в воздухе» (в «Голосе» — большая по центру нижней панели).
 * Ждёт — цвета акцента, от неё мерно расходятся и тают три кольца.
 * Слушает — вырастает, сама кнопка и ореол пульсируют в такт голосу.
 * Держат — 🎙: отпустил — записано. Коротко нажали — пишет без рук, и на кнопке ✓: нажал — записано.
 * Держа, смахнул влево к ✕ — запись отменена. Без рук смахивать нечего: там ✕ и ✓ — обычные кнопки.
 */
export function MicButton({
  listening,
  held,
  level,
  onPress,
  onHold,
  onRelease,
  onCancel,
  drag,
  big = false,
}: Props) {
  const { colors } = useTheme();
  const styles = useStyles();
  const reach = big ? WAVE_REACH : WAVE_REACH_FLOATING;
  const reducedMotion = useReducedMotion();
  const grow = useSharedValue(listening ? 1 : 0); // 0 — ждёт, 1 — слушает
  const wave = useSharedValue(0); // 0…1 по кругу
  // Всё решают касания: палец может съехать с кнопки, и «нажатия» тогда не будет. А читалка экрана касаний
  // не шлёт, только «нажатие», — поэтому onPress срабатывает, только если касания не было
  const touched = useRef(false);
  const startedNow = useRef(false); // запись начало это касание
  const startedAt = useRef(0);
  const swiped = useRef(false); // смахнули к ✕ или увели палец с ✓
  const origin = useRef({ x: 0, y: 0 });
  const press = () => {
    if (!touched.current) onPress();
    touched.current = false;
  };

  const touchStart = (e: GestureResponderEvent) => {
    touched.current = true;
    startedNow.current = !listening;
    startedAt.current = Date.now();
    origin.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
    swiped.current = false;
    if (listening) return;
    onPress();
    onHold(true);
  };
  const touchMove = (e: GestureResponderEvent) => {
    if (!listening || swiped.current) return;
    const moved = origin.current.x - e.nativeEvent.pageX;
    // ✓ — обычная кнопка: увёл палец — передумал нажимать, запись идёт дальше
    if (!startedNow.current) {
      if (Math.hypot(moved, origin.current.y - e.nativeEvent.pageY) > touch) swiped.current = true;
      return;
    }
    if (moved >= size.swipeCancel) {
      swiped.current = true;
      drag.set(withTiming(0, { duration: RETURN_MS }));
      onCancel();
      return;
    }
    drag.set(Math.max(moved, 0));
  };
  const touchEnd = () => {
    drag.set(withTiming(0, { duration: RETURN_MS }));
    const action = releaseAction({
      startedNow: startedNow.current,
      heldMs: Date.now() - startedAt.current,
      swiped: swiped.current,
      listening,
    });
    if (action === 'finish') onRelease();
    // Отпустил раньше, чем запись успела начаться, — начнётся уже без рук
    else if (startedNow.current) onHold(false);
  };
  // Касание забрала система — например, вопросом о разрешении: человек ничего не закончил, пишем без рук
  const touchCancel = () => {
    drag.set(withTiming(0, { duration: RETURN_MS }));
    if (startedNow.current) onHold(false);
  };

  // Запись закончилась сама, пока палец тянул кнопку, — вернуть на место
  useEffect(() => {
    if (!listening) drag.set(withTiming(0, { duration: RETURN_MS }));
  }, [drag, listening]);

  useEffect(() => {
    grow.set(withTiming(listening ? 1 : 0, { duration: reducedMotion ? 0 : GROW_MS }));
  }, [grow, listening, reducedMotion]);

  useEffect(() => {
    if (listening || reducedMotion) {
      cancelAnimation(wave);
      wave.set(0);
      return;
    }
    wave.set(0);
    wave.set(withRepeat(withTiming(1, { duration: WAVE_MS, easing: Easing.linear }), -1));
    return () => cancelAnimation(wave);
  }, [wave, listening, reducedMotion]);

  // Размер, а не scale: кнопка стоит в углу и растёт вверх-влево, не наезжая на поле
  const sizeStyle = useAnimatedStyle(() => {
    const from = big ? size.voiceBig : size.voice;
    const to = big ? size.voiceBigListening : size.voiceListening;
    const d = from + (to - from) * grow.get();
    return { width: d, height: d, transform: [{ translateX: -drag.get() }] };
  });
  // withTiming — снаружи: это анимация, а не число, и «1 + k * withTiming(…)» даёт NaN — кнопка пропадает
  const pulseStyle = useAnimatedStyle(() => ({
    transform: [
      {
        scale: reducedMotion ? 1 : withTiming(1 + RING_PULSE * level.get(), { duration: PULSE_MS }),
      },
    ],
  }));
  const bodyStyle = useAnimatedStyle(() => ({
    transform: [
      {
        scale: !listening || reducedMotion ? 1 : withTiming(1 + BODY_PULSE * level.get(), { duration: PULSE_MS }),
      },
    ],
  }));

  return (
    <Animated.View
      entering={FadeIn.duration(200)}
      exiting={FadeOut.duration(150)}
      onTouchStart={touchStart}
      onTouchMove={touchMove}
      onTouchEnd={touchEnd}
      onTouchCancel={touchCancel}
      style={[styles.above, sizeStyle]}
    >
      {listening ? (
        <Animated.View style={[styles.pulse, pulseStyle]} />
      ) : (
        WAVES.map(({ phase, still }) => (
          <Wave key={phase} wave={wave} phase={phase} reach={reach} still={reducedMotion ? still : null} />
        ))
      )}
      <Animated.View style={[StyleSheet.absoluteFill, bodyStyle]}>
        <Pressable
          onPress={press}
          accessibilityRole="button"
          accessibilityLabel={listening ? copy.voice.stop : copy.voice.start}
          accessibilityState={{ busy: listening }}
          style={({ pressed }) => [
            styles.button,
            !listening && (big ? styles.glowBig : styles.glow),
            pressed && styles.pressed,
          ]}
        >
          <Icon
            name={listening && !held ? 'check' : 'mic'}
            size={big ? (listening ? 34 : 30) : listening ? 30 : 24}
            color={colors.mark}
            strokeWidth={listening && !held ? 2.8 : 2.2}
          />
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

type WaveProps = {
  wave: SharedValue<number>;
  phase: number;
  reach: number; // на сколько кнопок кольцо вырастает у края
  still: { reach: number; opacity: number } | null; // null — кольцо движется
};

function Wave({ wave, phase, reach, still }: WaveProps) {
  const styles = useStyles();
  const frame = useAnimatedStyle(() => {
    if (still !== null) return { opacity: still.opacity, transform: [{ scale: 1 + reach * still.reach }] };
    const p = (wave.get() + phase) % 1;
    const eased = 1 - (1 - p) ** 2; // быстро отходит от кнопки, у края замедляется
    return {
      opacity: WAVE_OPACITY * (1 - p),
      transform: [{ scale: 1 + reach * eased }],
    };
  });
  return <Animated.View style={[styles.wave, frame]} />;
}

const useStyles = themedStyles(({ colors, details }) => ({
  // Смахивают — кнопка едет поверх стрелок и ✕; elevation — у самой кнопки внутри, без тени от прямоугольника
  above: {
    zIndex: 1,
  },
  wave: {
    ...StyleSheet.absoluteFill,
    borderRadius: circle,
    borderWidth: 1,
    borderColor: colors.accent,
    pointerEvents: 'none',
  },
  pulse: {
    ...StyleSheet.absoluteFill,
    borderRadius: circle,
    backgroundColor: colors.listeningRing,
  },
  // Тень — будто кнопка висит над экраном; в «Голосе» вместо тени свечение
  button: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: circle,
    backgroundColor: colors.accent,
    ...(details.glow === null ? { elevation: 8, shadowColor: colors.shadow } : {}),
  },
  glow: details.glow === null ? {} : { boxShadow: `0 0 30px ${details.glow}` },
  glowBig: details.glow === null ? {} : { boxShadow: `0 0 36px ${details.glow}` },
  pressed: {
    opacity: pressedOpacity,
  },
}));
