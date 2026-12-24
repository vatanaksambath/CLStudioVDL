export const ENGINE: string;
export const AZURE_LIST: { ShortName: string; DisplayName: string; Gender: string; Locale: string; StyleList?: string[] }[];
export interface FakeLine { start: number; end: number; hz: number; text: string; who: number }
export function tone(seconds: number, hz: number, rate?: number, loud?: number): Buffer;
export function fakeAzure(key?: string): Promise<{ base: string; key: string; state: { calls: { voice: string; style?: string; text: string; ssml: string; format: string; type: string }[]; answer: { status: number; retry?: number; text?: string }[]; slow: number; list: number }; close(): Promise<void> }>;
export function fakeModels(): Promise<{ base: string; state: { asked: { url: string; from: number }[]; cut: number; slow: number; damaged: boolean }; sums: Record<string, string>; close(): Promise<void> }>;
export function talk(dir: string, name: string, seconds: number, lines: FakeLine[], o?: { language?: string; music?: number; slow?: number }): { sound: string; say: string; set(o: Record<string, unknown>): void };
export function ffmpegRun(ff: string, ...a: string[]): Promise<void>;
