const LENGTH_S = 0.11
const RISE_S = 0.066
const ATTACK_S = 0.004
const LOUDNESS = 0.45
const SILENCE = 0.0001

export function playPop(): void {
  const context = new AudioContext()
  const tone = context.createOscillator()
  const volume = context.createGain()
  const start = context.currentTime
  tone.frequency.setValueAtTime(320, start)
  tone.frequency.exponentialRampToValueAtTime(880, start + RISE_S)
  volume.gain.setValueAtTime(SILENCE, start)
  volume.gain.exponentialRampToValueAtTime(LOUDNESS, start + ATTACK_S)
  volume.gain.exponentialRampToValueAtTime(SILENCE, start + LENGTH_S)
  tone.connect(volume).connect(context.destination)
  tone.onended = () => void context.close()
  tone.start(start)
  tone.stop(start + LENGTH_S)
}
