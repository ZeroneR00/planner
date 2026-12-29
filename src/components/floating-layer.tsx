import type { ReactNode } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { ListenCatcher } from '@/components/listen-catcher';
import { MicButton } from '@/components/mic-button';
import type { Composer } from '@/hooks/use-composer';
import { useKeyboardShown } from '@/hooks/use-keyboard-shown';
import { themedStyles, useTheme } from '@/hooks/use-theme';
import { copy } from '@/lib/copy';
import { pressedOpacity, size, space } from '@/theme';

type Props = { composer: Composer; children?: ReactNode };

/**
 * Всё, что висит над списком у нижнего края: 🎙 справа и под ней плашка «Вернуть» (children).
 * Столбиком — плашка любой высоты поднимает кнопку, и они не налезают друг на друга.
 * Пока слушает — слева от 🎙 «Отменить»; под ними слой «тап по списку — закончить».
 */
export function FloatingLayer({ composer: c, children }: Props) {
  const { colors, details, text } = useTheme();
  const styles = useStyles();
  const keyboardShown = useKeyboardShown();
  // Поле пустое и клавиатура спрятана: тап по полю, чтобы печатать, прячет кнопку без лишнего нажатия.
  // Пока слушает, слова уже в поле — кнопка остаётся. В Expo Go модуля голоса нет — и кнопки нет.
  // В «Голосе» 🎙 не «в воздухе», а по центру нижней панели
  const showMic =
    details.footer === 'field' &&
    c.mic.available &&
    !c.editing &&
    !c.camera &&
    (c.mic.listening || (!c.typing && !keyboardShown));

  // Клавиатура при диктовке не нужна, а без фокуса тап по полю вызовет onFocus — и остановит запись
  const toggleVoice = () => {
    Keyboard.dismiss();
    c.toggleVoice();
  };

  return (
    <>
      <ListenCatcher composer={c} />
      {/* box-none: пустое место слоя не мешает листать и тапать список под ним */}
      <View style={styles.layer} pointerEvents="box-none">
        {showMic && (
          <View style={styles.mic} pointerEvents="box-none">
            {c.mic.listening && (
              <Pressable
                onPress={c.cancelVoice}
                accessibilityRole="button"
                accessibilityLabel={copy.voice.cancelLabel}
                style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}
              >
                <Icon name="close" size={18} color={colors.text} strokeWidth={2.2} />
                <Text style={[text.buttonSecondary, styles.cancelText]}>{copy.voice.cancel}</Text>
              </Pressable>
            )}
            <MicButton listening={c.mic.listening} level={c.mic.level} onPress={toggleVoice} />
          </View>
        )}
        {children}
      </View>
    </>
  );
}

const useStyles = themedStyles(({ colors, radius }) => ({
  layer: {
    position: 'absolute',
    left: space[12],
    right: space[12],
    bottom: space[8],
    gap: space[12],
  },
  // Правый край — как у строк списка. Снизу запас: кольцо и ореол на громком голосе не заходят на поле
  mic: {
    alignSelf: 'flex-end',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[24], // ореол на громком голосе не заходит на «Отменить»
    marginRight: space[4],
    marginBottom: space[12],
  },
  cancel: {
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
    elevation: 8,
    shadowColor: colors.shadow,
  },
  // Цвет — явно: в темах с заливкой у стиля кнопки он может быть другим
  cancelText: {
    color: colors.text,
  },
  pressed: {
    opacity: pressedOpacity,
  },
}));
