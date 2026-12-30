"""Сигналы напоминаний: синтез без пакетов и чужих записей. Запуск: python scripts/make-sounds.py"""
import math
import struct
import wave
from pathlib import Path

RATE = 22050
PEAK = 10 ** (-3 / 20)  # −3 дБ
OUT = Path(__file__).resolve().parent.parent / "modules/jarvis-voice/android/src/main/res/raw"


def tone(buf, start, freq, length, decay, gain=1.0, partials=((1, 1.0),), attack=0.006):
    """Нота: сумма обертонов (кратность, громкость); высокие затихают быстрее."""
    first = int(start * RATE)
    for i in range(int(length * RATE)):
        if first + i >= len(buf):
            break
        t = i / RATE
        rise = min(1.0, t / attack)
        value = sum(
            a * math.sin(2 * math.pi * freq * k * t) * math.exp(-decay * t * (1 + 0.35 * (k - 1)))
            for k, a in partials
        )
        buf[first + i] += gain * rise * value


def soft():
    buf = [0.0] * int(1.6 * RATE)
    warm = ((1, 1.0), (2, 0.25), (3, 0.06))
    tone(buf, 0.0, 523.25, 1.4, 4.0, 0.9, warm, attack=0.02)
    tone(buf, 0.28, 783.99, 1.3, 3.6, 1.0, warm, attack=0.02)
    return buf


def bright():
    buf = [0.0] * int(1.1 * RATE)
    clear = ((1, 1.0), (2, 0.35), (4, 0.12))
    for n, freq in enumerate((659.25, 880.0, 1318.51)):
        tone(buf, n * 0.12, freq, 0.8, 7.0 if n < 2 else 5.0, 0.9, clear)
    return buf


def drop():
    # Высота быстро ползёт вверх — «бульк»; второй тише, как отскок
    buf = [0.0] * int(0.8 * RATE)
    for start, low, high, gain in ((0.0, 420, 1250, 1.0), (0.2, 620, 1650, 0.45)):
        phase = 0.0
        for i in range(int(0.3 * RATE)):
            t = i / RATE
            phase += 2 * math.pi * (low + (high - low) * (1 - math.exp(-t * 28))) / RATE
            buf[int(start * RATE) + i] += gain * min(1.0, t / 0.004) * math.exp(-t * 17) * math.sin(phase)
    return buf


def bell():
    buf = [0.0] * int(1.8 * RATE)
    # Негармоничные обертоны — по ним ухо и узнаёт колокольчик
    tone(buf, 0.0, 1046.5, 1.8, 2.4, 1.0, ((1, 1.0), (2.0, 0.45), (2.76, 0.4), (5.4, 0.18)), attack=0.002)
    return buf


def save(name, buf):
    fade = int(0.06 * RATE)
    for i in range(fade):
        buf[-1 - i] *= i / fade
    scale = PEAK / max(abs(v) for v in buf)
    path = OUT / f"jarvis_sound_{name}.wav"
    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(RATE)
        f.writeframes(b"".join(struct.pack("<h", round(v * scale * 32767)) for v in buf))
    print(path.name, f"{len(buf) / RATE:.2f} s", path.stat().st_size, "bytes")


if __name__ == "__main__":
    for make in (soft, bright, drop, bell):
        save(make.__name__, make())
