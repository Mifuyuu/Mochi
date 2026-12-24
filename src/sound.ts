let context: AudioContext | undefined;

// Both are made here, so there are no files, and are a little different each time.

/** One soft bubble. */
export const squeak = () => now(480, 960, 0.2);

/** The bubble slowly runs out. */
export const melt = () => now(800, 200, 1.1);

function now(from: number, to: number, length: number) {
  context ??= new AudioContext();
  // Windows can put it to sleep.
  void context.resume();
  const pitch = 0.94 + Math.random() * 0.12;
  play(context, context.currentTime, from * pitch, to * pitch, length);
}

export function play(context: BaseAudioContext, at: number, from: number, to: number, length: number) {
  const volume = context.createGain();
  // Never from or to nothing at once, which would click.
  volume.gain.setValueAtTime(0.0001, at);
  volume.gain.exponentialRampToValueAtTime(0.16, at + 0.015);
  volume.gain.exponentialRampToValueAtTime(0.0001, at + length);
  volume.connect(context.destination);
  const tone = context.createOscillator();
  tone.frequency.setValueAtTime(from, at);
  tone.frequency.exponentialRampToValueAtTime(to, at + length / 2);
  tone.connect(volume);
  tone.start(at);
  tone.stop(at + length + 0.01);
}
