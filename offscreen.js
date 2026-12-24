// The sound is generated here, two short soft notes: there is no audio file.
chrome.runtime.onMessage.addListener(({ type }) => {
  if (type !== "chime") return;
  const context = new AudioContext();
  const start = context.currentTime + 0.05;
  [659.25, 987.77].forEach((frequency, index) => {
    const at = start + index * 0.16;
    const tone = new OscillatorNode(context, { type: "sine", frequency });
    const volume = new GainNode(context, { gain: 0 });
    volume.gain.setValueAtTime(0, at);
    volume.gain.linearRampToValueAtTime(0.25, at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.5);
    tone.connect(volume).connect(context.destination);
    tone.start(at);
    tone.stop(at + 0.55);
    if (index === 1) tone.onended = () => context.close();
  });
});
