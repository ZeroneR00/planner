import { useState } from 'react';
import { Keyboard, View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';

import { AddedCard } from '@/components/added-card';
import { CancelSwipe } from '@/components/cancel-swipe';
import { ListenCatcher } from '@/components/listen-catcher';
import { MicButton } from '@/components/mic-button';
import { UndoBar } from '@/components/undo-bar';
import type { Composer } from '@/hooks/use-composer';
import { useKeyboardShown } from '@/hooks/use-keyboard-shown';
import { usePlanner } from '@/hooks/use-planner';
import { themedStyles, useTheme } from '@/hooks/use-theme';
import { useUndo, type AddedNotice } from '@/hooks/use-undo';
import { removeAdded } from '@/lib/added';
import { copy } from '@/lib/copy';
import { space } from '@/theme';

type Props = { composer: Composer };

/**
 * Всё, что висит над списком у нижнего края: 🎙 справа и под ней плашка «Вернуть» или окошко «✓ Записал».
 * Столбиком — плашка любой высоты поднимает кнопку, и они не налезают друг на друга.
 * Пока слушает — слева от 🎙 ✕, к ней 🎙 можно смахнуть; под ними слой «тап по списку — закончить».
 */
export function FloatingLayer({ composer: c }: Props) {
  const { details } = useTheme();
  const planner = usePlanner();
  const undo = useUndo();
  const { notice } = undo;
  // Плашка ушла, пока держат 🎙, — её место остаётся до конца записи, иначе кнопка упала бы из-под пальца
  const [noticeHeight, setNoticeHeight] = useState(0);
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

  const editAdded = ({ key, target }: AddedNotice) => {
    undo.expire(key);
    if (target.kind === 'rule') {
      const rule = planner.rules.find((r) => r.id === target.id);
      if (rule !== undefined) c.startRuleEdit(rule);
      return;
    }
    const task = planner.tasks.find((t) => t.id === target.id);
    if (task !== undefined) c.startEdit(task);
  };

  const removeNotice = ({ key, title, target }: AddedNotice) => {
    const changes = removeAdded(planner, target.id);
    if (changes === null) undo.expire(key);
    else undo.commit(changes, copy.undo.removed(title));
  };

  return (
    <>
      <ListenCatcher composer={c} />
      {/* box-none: пустое место слоя не мешает листать и тапать список под ним */}
      <View style={styles.layer} pointerEvents="box-none">
        {showMic && (
          <View style={styles.mic} pointerEvents="box-none">
            {c.mic.listening && <CancelSwipe held={c.mic.held} drag={drag} onPress={c.cancelVoice} />}
            <MicButton
              listening={c.mic.listening}
              held={c.mic.held}
              level={c.mic.level}
              drag={drag}
              onPress={toggleVoice}
              onHold={c.holdVoice}
              onRelease={c.releaseVoice}
              onCancel={c.cancelVoice}
            />
          </View>
        )}
        <View
          pointerEvents="box-none"
          onLayout={(e) => setNoticeHeight(e.nativeEvent.layout.height)}
          style={[notice !== null && styles.notice, c.mic.listening && { minHeight: noticeHeight }]}
        >
          {notice?.kind === 'undo' && (
            <UndoBar notice={notice} onUndo={undo.revert} onExpire={undo.expire} />
          )}
          {notice?.kind === 'added' && (
            <AddedCard
              key={notice.key}
              notice={notice}
              onTouch={() => undo.touch(notice.key)}
              onEdit={() => editAdded(notice)}
              onRemove={() => removeNotice(notice)}
              onClose={() => undo.expire(notice.key)}
            />
          )}
        </View>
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
  },
  notice: {
    paddingTop: space[12],
  },
  // Правый край — как у строк списка. Снизу запас: кольцо и ореол на громком голосе не заходят на поле
  mic: {
    alignSelf: 'flex-end',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[14],
    marginRight: space[4],
    marginBottom: space[12],
  },
}));
