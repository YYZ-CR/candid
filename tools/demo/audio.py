"""The demo video's soundtrack, synthesised: a warm electric-piano loop at 100 bpm
in F, soft drums and bass under the middle, and UI sounds (clicks, keys,
whooshes, a pop) at the times the stage reports in out/events.json.

    python tools/demo/audio.py        writes tools/demo/out/candid-audio.wav
"""
import json
import os
import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfilt, fftconvolve

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'out')
SR = 48000
LENGTH = 40.0
BPM = 100
BEAT = 60 / BPM
BAR = 4 * BEAT
N = int(LENGTH * SR)
rng = np.random.default_rng(7)
ev = json.load(open(os.path.join(OUT, 'events.json')))


def midi(n):
    return 440.0 * 2 ** ((n - 69) / 12)


def place(bus, sig, t, gain=1.0):
    i = int(t * SR)
    if i >= len(bus):
        return
    j = min(len(bus), i + len(sig))
    bus[i:j] += sig[: j - i] * gain


def lp(x, f, order=2):
    return sosfilt(butter(order, f, 'low', fs=SR, output='sos'), x)


def hp(x, f, order=2):
    return sosfilt(butter(order, f, 'high', fs=SR, output='sos'), x)


def bp(x, lo, hi, order=2):
    return sosfilt(butter(order, [lo, hi], 'band', fs=SR, output='sos'), x)


# ── instruments ──────────────────────────────────────────────────────────────
def rhodes(f, dur=2.6, vel=1.0):
    """FM electric piano: a 1:1 pair with a decaying index, plus a short tine."""
    t = np.arange(int(dur * SR)) / SR
    idx = 1.6 * vel * np.exp(-t * 5) + 0.25
    mod = np.sin(2 * np.pi * f * t)
    body = np.sin(2 * np.pi * f * t + idx * mod)
    tine = np.sin(2 * np.pi * f * 14 * t) * np.exp(-t * 60) * 0.12 * vel
    env = (1 - np.exp(-t * 400)) * np.exp(-t * 1.25)
    trem = 1 + 0.06 * np.sin(2 * np.pi * 4.6 * t)
    return (body + tine) * env * trem * vel


def pad(freqs, dur, attack=1.2):
    t = np.arange(int(dur * SR)) / SR
    s = np.zeros_like(t)
    for f in freqs:
        for d in (-0.08, 0.08):
            ff = f * 2 ** (d / 12)
            s += np.sin(2 * np.pi * ff * t + rng.uniform(0, 6.28)) + 0.3 * np.sin(2 * np.pi * 2 * ff * t)
    env = np.minimum(1, t / attack) * np.minimum(1, (dur - t) / 0.8)
    return lp(s * env, 1800) / (len(freqs) * 2)


def bass(f, dur=0.9):
    t = np.arange(int(dur * SR)) / SR
    s = np.sin(2 * np.pi * f * t) + 0.25 * np.sin(2 * np.pi * 2 * f * t)
    env = (1 - np.exp(-t * 300)) * np.exp(-t * 2.2)
    return np.tanh(1.6 * s * env) * 0.8


def kick():
    t = np.arange(int(0.45 * SR)) / SR
    f = 45 + 110 * np.exp(-t * 30)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) * np.exp(-t * 9) * 1.0 + rng.normal(0, 1, len(t)) * np.exp(-t * 300) * 0.08


def snare():
    t = np.arange(int(0.3 * SR)) / SR
    noise = bp(rng.normal(0, 1, len(t)), 900, 7000) * np.exp(-t * 22)
    body = np.sin(2 * np.pi * 190 * t) * np.exp(-t * 30) * 0.4
    return (noise * 0.5 + body) * 0.55


def hat(open_=False):
    t = np.arange(int((0.25 if open_ else 0.06) * SR)) / SR
    return hp(rng.normal(0, 1, len(t)), 7000) * np.exp(-t * (14 if open_ else 70)) * 0.16


def click():
    t = np.arange(int(0.05 * SR)) / SR
    s = np.sin(2 * np.pi * 1900 * t) * np.exp(-t * 160) * 0.5 + hp(rng.normal(0, 1, len(t)), 3000) * np.exp(-t * 500) * 0.5
    return s


def key():
    t = np.arange(int(0.03 * SR)) / SR
    return hp(rng.normal(0, 1, len(t)), 2500 + rng.uniform(-400, 400)) * np.exp(-t * 400) * 0.35


def whoosh(dur=0.5):
    t = np.arange(int(dur * SR)) / SR
    n = rng.normal(0, 1, len(t))
    env = np.sin(np.pi * t / dur) ** 2
    lo = bp(n, 300, 1600) * (1 - t / dur)
    hi = bp(n, 1600, 6000) * (t / dur)
    return (lo + hi) * env * 0.22


def pop():
    t = np.arange(int(0.4 * SR)) / SR
    f = 520 + 380 * (1 - np.exp(-t * 40))
    s = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 14)
    bell = sum(np.sin(2 * np.pi * midi(n) * t) * np.exp(-t * 5) for n in (77, 81, 84)) * 0.12
    return s * 0.35 + bell


# ── the music ────────────────────────────────────────────────────────────────
# Fmaj9, Am9, Dm9, Bbmaj9, voiced around middle C.
CHORDS = [[53, 57, 60, 64, 67], [57, 60, 64, 67, 71], [50, 53, 57, 60, 64], [58, 62, 65, 69, 72]]
ROOTS = [41, 45, 38, 46]
keys_bus = np.zeros(N)
pad_bus = np.zeros(N)
drum_bus = np.zeros(N)
bass_bus = np.zeros(N)
arp_bus = np.zeros(N)

DRUMS_IN, DRUMS_OUT = 3.0, 34.2
END = 34.2  # the last chord rings from here
bars = int(np.ceil(LENGTH / BAR))
for b in range(bars):
    t0 = b * BAR
    ch = CHORDS[b % 4]
    if t0 >= END + 0.01:
        break
    # Piano: on one, and a softer push on the "and" of two.
    for n in ch:
        place(keys_bus, rhodes(midi(n), vel=0.9), t0 + rng.uniform(0, 0.012))
        if t0 + 1.5 * BEAT < END:
            place(keys_bus, rhodes(midi(n), dur=1.4, vel=0.55), t0 + 1.5 * BEAT + rng.uniform(0, 0.01))
    place(pad_bus, pad([midi(n) for n in ch[:3]], BAR + 0.6, attack=0.9), t0)
    # Arpeggio in eighths through the middle of the film.
    if 10.2 <= t0 < 33.6:
        pattern = [ch[2] + 12, ch[3] + 12, ch[4] + 12, ch[3] + 12, ch[1] + 12, ch[3] + 12, ch[4] + 12, ch[2] + 24]
        for i, n in enumerate(pattern):
            place(arp_bus, rhodes(midi(n), dur=0.6, vel=0.32 if i % 2 else 0.4), t0 + i * BEAT / 2)
    for i in range(4):
        tb = t0 + i * BEAT
        if DRUMS_IN <= tb < DRUMS_OUT:
            if i in (0, 2):
                place(drum_bus, kick(), tb)
            if i == 2 and b % 2:
                place(drum_bus, kick(), tb + BEAT / 2, 0.6)
            if i in (1, 3) and tb >= 5.4:
                place(drum_bus, snare(), tb)
            if tb >= 5.4:
                place(drum_bus, hat(), tb, 0.9)
                place(drum_bus, hat(open_=(i == 3 and b % 2 == 1)), tb + BEAT / 2, 0.7)
        if DRUMS_IN <= tb < DRUMS_OUT and i in (0, 2):
            place(bass_bus, bass(midi(ROOTS[b % 4])), tb)
        if DRUMS_IN <= tb < DRUMS_OUT and i == 3 and tb >= 5.4:
            place(bass_bus, bass(midi(ROOTS[b % 4] + 7), 0.4), tb + BEAT / 2, 0.6)

# The last chord rings out over the end card.
for n in CHORDS[0] + [72]:
    place(keys_bus, rhodes(midi(n), dur=5.5, vel=0.85), END + rng.uniform(0, 0.015))
place(pad_bus, pad([midi(n) for n in CHORDS[0][:3]], 5.6, attack=0.4), END)

# A soft riser into the first drop, and a cymbal-like swell into the end card.
for t_end, dur in ((5.4, 2.0), (34.2, 1.4)):
    tt = np.arange(int(dur * SR)) / SR
    swell = hp(rng.normal(0, 1, len(tt)), 2000) * (tt / dur) ** 3 * 0.045
    place(drum_bus, swell, t_end - dur)

# Sidechain: duck the sustained parts under each kick.
duck = np.ones(N)
for b in range(bars):
    for i in (0, 2):
        tb = b * BAR + i * BEAT
        if DRUMS_IN <= tb < DRUMS_OUT:
            k = int(tb * SR)
            tt = np.arange(int(0.35 * SR)) / SR
            seg = 1 - 0.35 * np.exp(-tt * 9)
            j = min(N, k + len(seg))
            duck[k:j] = np.minimum(duck[k:j], seg[: j - k])

music = (keys_bus * 0.30 + pad_bus * 0.22 + arp_bus * 0.16) * duck + bass_bus * 0.42 + drum_bus * 0.55

# Reverb: a synthetic hall tail on the music.
ir_t = np.arange(int(2.0 * SR)) / SR
ir = lp(rng.normal(0, 1, len(ir_t)), 5000) * np.exp(-ir_t * 3.2)
ir /= np.sqrt(np.sum(ir ** 2))
wet = fftconvolve(lp(music, 6000), ir)[:N]
music = music * 0.85 + wet * 0.28

# ── interface sounds ─────────────────────────────────────────────────────────
sfx = np.zeros(N)
for t in ev['clicks']:
    place(sfx, click(), t, 0.9)
for t in ev['keys']:
    place(sfx, key(), t, 0.8)
for t in ev['whoosh']:
    place(sfx, whoosh(0.5), t - 0.3, 1.0)
for t in ev['pops']:
    place(sfx, pop(), t, 0.7)

mix = music + sfx * 0.9
# Fade the very end.
fade = np.ones(N)
fs, fe = int(37.9 * SR), int(39.0 * SR)
fade[fs:fe] = np.linspace(1, 0, fe - fs)
fade[fe:] = 0
mix *= fade

# Loudness to roughly -14 LUFS (RMS as a stand-in), with a soft limiter.
rms = np.sqrt(np.mean(mix[: int(38 * SR)] ** 2))
mix *= 10 ** (-17 / 20) / rms
mix = np.tanh(mix * 1.1) / np.tanh(1.1)
mix = mix / max(1e-9, np.max(np.abs(mix))) * 0.93

# A little width: the arpeggio and hats lean apart.
left = mix + 0.04 * np.roll(arp_bus, 200) * duck
right = mix + 0.04 * np.roll(arp_bus, -200) * duck
stereo = np.stack([left, right], axis=1)
stereo /= max(1e-9, np.max(np.abs(stereo))) / 0.93
wavfile.write(os.path.join(OUT, 'candid-audio.wav'), SR, (stereo * 32767).astype(np.int16))
print('wrote', os.path.join(OUT, 'candid-audio.wav'))
