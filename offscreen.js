import { play } from "./lib/sounds.js";

let playing;

chrome.runtime.onMessage.addListener(({ type, tone }) => {
  if (type !== "play") return;
  // Trying several sounds in a row: the previous one fades out quickly.
  playing?.gain.setTargetAtTime(0, playing.context.currentTime, 0.03);
  const context = new AudioContext();
  const output = (playing = new GainNode(context));
  output.connect(context.destination);
  play(context, tone, output).then(() => {
    if (playing === output) playing = undefined;
    context.close();
  });
});
