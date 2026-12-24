// The offline speech engine: sherpa-onnx (Apache-2.0). It is loaded only inside the separate speech process (worker.ts).
// This file describes the few parts of it that the app uses.
export interface Wave { samples: Float32Array; sampleRate: number }
interface Stream { acceptWaveform(w: Wave): void; setOption(name: string, value: string): void; inputFinished(): void }
export interface Heard { text: string; lang?: string; tokens?: string[]; timestamps?: number[]; segment_texts?: string[]; segment_timestamps?: number[]; segment_durations?: number[] }
export interface Recognizer { createStream(): Stream; decode(s: Stream): void; getResult(s: Stream): Heard }
export interface Vad { acceptWaveform(samples: Float32Array): void; isEmpty(): boolean; front(outside?: boolean): { start: number; samples: Float32Array }; pop(): void; flush(): void }
export interface VoicePrint { createStream(): Stream; isReady(s: Stream): boolean; compute(s: Stream, outside?: boolean): Float32Array; dim: number }
export interface Separator { process(x: { samples: Float32Array[]; sampleRate: number; enableExternalBuffer: boolean }): { stems: Float32Array[][]; sampleRate: number } }
export interface Tts { generate(x: { text: string; enableExternalBuffer: boolean; generationConfig: object }): Wave; numSpeakers: number; sampleRate: number }
export interface Engine {
  version: string;
  OfflineRecognizer: new (config: object) => Recognizer;
  Vad: new (config: object, seconds: number) => Vad;
  SpeakerEmbeddingExtractor: new (config: object) => VoicePrint;
  OfflineSourceSeparation: new (config: object) => Separator;
  OfflineTts: new (config: object) => Tts;
  GenerationConfig: new (o: object) => object;
}

/** Inside Electron, memory of the engine cannot be shared with JavaScript: every result must be copied. */
export const COPY = false;

/** FAS_SPEECH_ENGINE: tests put a small stand-in here, so they need no big model files. */
export function loadEngine(): Engine {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (process.env.FAS_SPEECH_ENGINE ? require(process.env.FAS_SPEECH_ENGINE) : require("sherpa-onnx-node")) as Engine;
}
