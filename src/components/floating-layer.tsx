import type { ReactNode } from 'react';
import { Keyboard, View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';

import { CancelSwipe } from '@/components/cancel-swipe';
import { ListenCatcher } from '@/components/listen-catcher';
import { MicButton } from '@/components/mic-button';
import type { Composer } from '@/hooks/use-composer';
import { useKeyboardShown } from '@/hooks/use-keyboard-shown';
import { themedStyles, useTheme } from '@/hooks/use-theme';
import { space } from '@/theme';

type Props = { composer: Composer; children?: ReactNode };

/**
 * Всё, что висит над списком у нижнего края: 🎙 справа и под ней плашка «Вернуть» (children).
 * Столбиком — плашка любой высоты поднимает кнопку, и они не налезают друг на друга.
 * Пока слушает — слева от 🎙 «Отменить», к ней 🎙 можно смахнуть; под ними слой «тап по списку — закончить».
 */
export function FloatingLayer({ composer: c, children }: Props) {
  const { details } = useTheme();
  const drag = useSharedValue(0);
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
            {c.mic.listening && <CancelSwipe drag={drag} onPress={c.cancelVoice} />}
            <MicButton
              listening={c.mic.listening}
              level={c.mic.level}
              drag={drag}
              onPress={toggleVoice}
              onCancel={c.cancelVoice}
            />
          </View>
        )}
        {children}
      </View>
    </>
  );
}

const useStyles = themedStyles(() => ({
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
}));
