// Rocks the toolbar icon for a moment, like a small bell.
const SIZE = 32;
const FRAMES = 26;

export async function wiggle() {
  const icon = await createImageBitmap(await (await fetch(chrome.runtime.getURL("icons/32.png"))).blob());
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  try {
    for (let frame = 0; frame < FRAMES; frame++) {
      const angle = 0.38 * Math.sin(frame * 0.95) * (1 - frame / FRAMES);
      context.clearRect(0, 0, SIZE, SIZE);
      context.save();
      context.translate(SIZE / 2, SIZE / 2);
      context.rotate(angle);
      context.scale(0.92, 0.92);
      context.drawImage(icon, -SIZE / 2, -SIZE / 2, SIZE, SIZE);
      context.restore();
      await chrome.action.setIcon({ imageData: context.getImageData(0, 0, SIZE, SIZE) });
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  } finally {
    await chrome.action.setIcon({ path: { 16: "icons/16.png", 32: "icons/32.png" } });
  }
}
