// Every sound is generated here: there are no audio files. They are meant to be
// heard many times a day, so they are short and soft: gentle attacks, natural
// decays, few high frequencies, a little room, and the same perceived volume.

// Overtones: [multiple of the note, volume, how long it lasts compared to the note].
const INSTRUMENTS = {
  vibraphone: { attack: 0.005, partials: [[1, 1, 1], [4, 0.16, 0.3], [10, 0.02, 0.08]] },
  marimba: { attack: 0.004, partials: [[1, 1, 1], [3.93, 0.2, 0.2], [9.5, 0.03, 0.07]] },
  kalimba: { attack: 0.004, partials: [[1, 1, 1], [2, 0.12, 0.6], [5.42, 0.09, 0.12]] },
  piano: { attack: 0.012, partials: [[1, 1, 1], [2.001, 0.4, 0.7], [3.004, 0.15, 0.5], [4.01, 0.06, 0.35], [5.02, 0.02, 0.25]] },
  harp: { attack: 0.004, partials: [[1, 1, 1], [2, 0.42, 0.6], [3, 0.2, 0.4], [4, 0.1, 0.3], [5, 0.04, 0.2]] },
  guitar: { attack: 0.006, partials: [[1, 1, 1], [2, 0.55, 0.7], [3, 0.28, 0.5], [4, 0.09, 0.35], [5, 0.07, 0.25]] },
  musicBox: { attack: 0.003, partials: [[1, 1, 1], [3, 0.09, 0.3], [6.3, 0.03, 0.12]] },
  electricPiano: { attack: 0.008, partials: [[1, 1, 1], [2, 0.2, 0.6], [3, 0.05, 0.4], [7, 0.03, 0.1]] },
  glass: { attack: 0.01, partials: [[1, 1, 1], [1.003, 0.5, 1], [2.76, 0.07, 0.4]] },
  bell: { attack: 0.006, partials: [[0.5, 0.25, 1], [1, 1, 0.9], [1.5, 0.1, 0.5], [2, 0.35, 0.6], [3, 0.12, 0.35], [4.2, 0.05, 0.2]] },
  bowl: { attack: 0.035, partials: [[1, 1, 1], [1.004, 0.8, 1], [2.72, 0.28, 0.6], [2.73, 0.2, 0.6], [5.1, 0.05, 0.3]] },
  air: { attack: 0.16, partials: [[1, 1, 1], [1.003, 0.6, 1], [2, 0.14, 0.8]] },
  wood: { attack: 0.003, partials: [[1, 1, 1], [2.4, 0.25, 0.4]] },
  pure: { attack: 0.012, partials: [[1, 1, 1]] },
};

// `level` evens out the perceived volume. Notes: [pitch (60 = middle C), start in s, duration in s, volume, pitch to slide to].
export const SOUNDS = {
  chime: { group: "melodies", play: "vibraphone", level: 0.146, notes: [[76, 0, 1, 0.9], [83, 0.15, 1.2, 1]] },
  vibraphone: { group: "melodies", play: "vibraphone", level: 0.166, notes: [[72, 0, 1.2, 0.9], [79, 0.11, 1.2, 0.8], [86, 0.23, 1.3, 0.6]] },
  marimba: { group: "melodies", play: "marimba", level: 0.19, notes: [[67, 0, 0.5, 0.9], [72, 0.1, 0.5, 0.9], [76, 0.2, 0.7, 1]] },
  kalimba: { group: "melodies", play: "kalimba", level: 0.178, notes: [[72, 0, 0.8, 1], [79, 0.12, 0.8, 0.8], [76, 0.25, 1, 0.8]] },
  piano: { group: "melodies", play: "piano", level: 0.166, notes: [[60, 0, 1.4, 0.6], [67, 0.02, 1.4, 0.6], [74, 0.17, 1.2, 0.7], [76, 0.33, 1.4, 0.8]] },
  harp: { group: "melodies", play: "harp", level: 0.144, notes: [[72, 0, 1, 0.7], [76, 0.08, 1, 0.7], [79, 0.16, 1, 0.8], [84, 0.25, 1.3, 0.8]] },
  guitar: { group: "melodies", play: "guitar", level: 0.124, notes: [[62, 0, 1.2, 0.8], [69, 0.07, 1.2, 0.7], [74, 0.14, 1.2, 0.8], [78, 0.22, 1.3, 0.7]] },
  musicbox: { group: "melodies", play: "musicBox", level: 0.143, notes: [[84, 0, 0.9, 0.9], [88, 0.15, 0.9, 0.8], [91, 0.3, 1.1, 0.7]] },
  dawn: { group: "melodies", play: "electricPiano", level: 0.155, notes: [[65, 0, 1.4, 0.8], [72, 0.09, 1.3, 0.7], [76, 0.19, 1.3, 0.7], [79, 0.31, 1.4, 0.7]] },
  bell: { group: "calm", play: "bell", level: 0.174, notes: [[76, 0, 1.8, 1]] },
  bowl: { group: "calm", play: "bowl", level: 0.097, notes: [[64, 0, 2.4, 1]] },
  crystal: { group: "calm", play: "glass", level: 0.151, notes: [[84, 0, 1, 0.8], [91, 0.13, 1, 0.5], [88, 0.28, 1.2, 0.6]] },
  breeze: { group: "calm", play: "air", level: 0.129, notes: [[67, 0, 1.4, 0.8], [72, 0.08, 1.4, 0.7], [76, 0.16, 1.5, 0.6]] },
  drop: { group: "calm", play: "pure", level: 0.42, notes: [[68, 0, 0.16, 1, 86], [73, 0.18, 0.15, 0.7, 90]] },
  bird: { group: "calm", play: "pure", level: 0.26, notes: [[94, 0, 0.08, 0.7, 99], [99, 0.1, 0.1, 0.8, 92], [95, 0.28, 0.07, 0.6, 100], [100, 0.37, 0.12, 0.7, 92]] },
  tap: { group: "brief", play: "marimba", level: 0.33, notes: [[76, 0, 0.45, 1]] },
  bubble: { group: "brief", play: "pure", level: 0.5, notes: [[64, 0, 0.15, 1, 80]] },
  knock: { group: "brief", play: "wood", level: 0.44, notes: [[64, 0, 0.13, 1, 57], [64, 0.17, 0.15, 0.9, 57]] },
  beep: { group: "brief", play: "pure", level: 0.45, notes: [[81, 0, 0.12, 0.8], [81, 0.16, 0.14, 0.8]] },
};

const ROOM = 0.9; // seconds of echo

// The echo of a small room: noise that fades out, a little different on each side.
function room(context) {
  const buffer = context.createBuffer(2, ROOM * context.sampleRate, context.sampleRate);
  for (const side of [0, 1]) {
    const samples = buffer.getChannelData(side);
    let smooth = 0;
    for (let i = 0; i < samples.length; i++) {
      smooth += 0.25 * (Math.random() * 2 - 1 - smooth); // fewer high frequencies
      samples[i] = smooth * (1 - i / samples.length) ** 4;
    }
  }
  return new ConvolverNode(context, { buffer });
}

const hertz = (pitch) => 440 * 2 ** ((pitch - 69) / 12);

// Plays a sound and resolves when it ends. An unknown name plays the first one.
export function play(context, name, output = context.destination) {
  const { play: instrument, level, notes } = Object.hasOwn(SOUNDS, name) ? SOUNDS[name] : SOUNDS.chime;
  const { attack, partials } = INSTRUMENTS[instrument];
  const start = context.currentTime + 0.05;
  const mix = new GainNode(context, { gain: level });
  const soft = new BiquadFilterNode(context, { type: "lowpass", frequency: 5000, Q: 0.5 });
  mix.connect(soft).connect(output);
  soft.connect(room(context)).connect(new GainNode(context, { gain: 0.35 })).connect(output);

  for (const [pitch, delay, duration, volume, slide = pitch] of notes) {
    const at = start + delay;
    for (const [multiple, strength, life] of partials) {
      const end = at + attack + duration * life;
      const tone = new OscillatorNode(context, { frequency: hertz(pitch) * multiple });
      tone.frequency.setValueAtTime(hertz(pitch) * multiple, at);
      tone.frequency.exponentialRampToValueAtTime(hertz(slide) * multiple, end);
      const gain = new GainNode(context, { gain: 0 });
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(volume * strength, at + attack);
      gain.gain.setTargetAtTime(0, at + attack, (duration * life) / 7);
      tone.connect(gain).connect(mix);
      tone.start(at);
      tone.stop(end);
    }
  }

  const last = Math.max(...notes.map(([, delay, duration]) => delay + duration));
  const clock = new ConstantSourceNode(context, { offset: 0 });
  clock.connect(output);
  clock.start();
  clock.stop(start + attack + last + ROOM);
  return new Promise((resolve) => (clock.onended = resolve));
}
