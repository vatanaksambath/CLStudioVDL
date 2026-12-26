export function aweme(id: string | number, o?: Record<string, unknown>): Record<string, unknown>;
export interface FakeCall { path: string; q: Record<string, string>; body: Record<string, unknown> | null; method: string; headers: Record<string, string> }
export interface FakeState { wmBusy?: number; coverBusy?: number; apart?: boolean; noDownload?: boolean; flaky: Set<string>; limited: number; cookieExpired: boolean; files: Map<string, string>; slow: number; down: Set<string>; cover?: Uint8Array | (() => Uint8Array) }
export function fakePlatforms(o?: Partial<FakeState>): Promise<{ base: string; calls: FakeCall[]; state: FakeState; close(): Promise<void> }>;
