import { followOutput } from './audio-output';

export type Track = {
  name: string;
  buffer: AudioBuffer;
  gain: GainNode;
  source: AudioBufferSourceNode | null;
};

/** Plays decoded stems on one shared clock so lyrics and timeline follow the audio, never the other way round. */
export class Engine {
  readonly context = new AudioContext();
  /** Keeps the sound on the output chosen in the settings. */
  readonly stopFollowingOutput = followOutput(this.context);
  readonly tracks: Track[] = [];
  private offset = 0;
  private startedAt = 0;
  private running = false;

  constructor() {
    document.addEventListener('visibilitychange', this.releaseIdleOutput);
  }

  get duration(): number {
    return Math.max(0, ...this.tracks.map((track) => track.buffer.duration));
  }

  get playing(): boolean {
    return this.running;
  }

  async addTrack(name: string, bytes: ArrayBuffer): Promise<void> {
    const buffer = await this.context.decodeAudioData(bytes);
    const gain = this.context.createGain();
    gain.connect(this.context.destination);
    this.tracks.push({ name, buffer, gain, source: null });
  }

  position(): number {
    const now = this.running
      ? this.offset + (this.context.currentTime - this.startedAt)
      : this.offset;
    return Math.min(now, this.duration);
  }

  async play(): Promise<void> {
    if (this.running) {
      return;
    }
    await this.context.resume();
    for (const track of this.tracks) {
      const source = this.context.createBufferSource();
      source.buffer = track.buffer;
      source.connect(track.gain);
      source.start(0, this.offset);
      track.source = source;
    }
    this.startedAt = this.context.currentTime;
    this.running = true;
  }

  pause(): void {
    if (!this.running) {
      return;
    }
    this.offset = this.position();
    this.stopSources();
    this.running = false;
  }

  async seek(seconds: number): Promise<void> {
    const wasPlaying = this.running;
    this.pause();
    this.offset = Math.min(Math.max(0, seconds), this.duration);
    if (wasPlaying) {
      await this.play();
    }
  }

  setVolume(name: string, volume: number): void {
    const track = this.tracks.find((candidate) => candidate.name === name);
    if (track !== undefined) {
      track.gain.gain.value = volume;
    }
  }

  dispose(): void {
    this.stopSources();
    this.stopFollowingOutput();
    document.removeEventListener('visibilitychange', this.releaseIdleOutput);
    void this.context.close();
  }

  /** macOS can break an output left open by a covered window, and only a suspend lets play() start it anew. */
  private readonly releaseIdleOutput = (): void => {
    if (!this.running || this.position() >= this.duration) {
      void this.context.suspend();
    }
  };

  private stopSources(): void {
    for (const track of this.tracks) {
      track.source?.stop();
      track.source?.disconnect();
      track.source = null;
    }
  }
}

const PEAKS_PER_SECOND = 100;

/** Loudest sample per slice of the first channel of every track, for drawing the waveform. */
export function peaksOf(engine: Engine): Float32Array {
  const length = Math.ceil(engine.duration * PEAKS_PER_SECOND);
  const peaks = new Float32Array(length);
  for (const { buffer } of engine.tracks) {
    const data = buffer.getChannelData(0);
    const slice = Math.max(1, Math.floor(buffer.sampleRate / PEAKS_PER_SECOND));
    for (let index = 0; index < length; index += 1) {
      let peak = 0;
      const from = index * slice;
      for (let sample = from; sample < Math.min(from + slice, data.length); sample += 1) {
        peak = Math.max(peak, Math.abs(data[sample] ?? 0));
      }
      peaks[index] = Math.max(peaks[index] ?? 0, peak);
    }
  }
  return peaks;
}

export { PEAKS_PER_SECOND };

const ONSET_STEP_SECONDS = 0.05;
const ONSET_LEVEL = 0.2;

/** Loudness of the separated voice every 50 ms, and its usual loud level; null without a voice track. */
function voiceLevels(engine: Engine): { levels: number[]; loud: number } | null {
  const voice = engine.tracks.find((track) => track.name === 'vocals');
  if (voice === undefined) {
    return null;
  }
  const data = voice.buffer.getChannelData(0);
  const step = Math.max(1, Math.round(voice.buffer.sampleRate * ONSET_STEP_SECONDS));
  const levels: number[] = [];
  for (let from = 0; from < data.length; from += step) {
    let sum = 0;
    const to = Math.min(from + step, data.length);
    for (let index = from; index < to; index += 1) {
      sum += (data[index] ?? 0) ** 2;
    }
    levels.push(Math.sqrt(sum / (to - from)));
  }
  const loud = levels.toSorted((a, b) => a - b)[Math.floor(levels.length * 0.95)] ?? 0;
  return { levels, loud };
}

/**
 * Seconds at which the separated voice starts: the first moment its loudness
 * reaches a fifth of its usual loud level. `null` without a separated voice track.
 */
export function vocalOnset(engine: Engine): number | null {
  const voice = voiceLevels(engine);
  const first = voice?.levels.findIndex((level) => level >= voice.loud * ONSET_LEVEL && level > 0);
  return first === undefined || first < 0 ? null : first * ONSET_STEP_SECONDS;
}
