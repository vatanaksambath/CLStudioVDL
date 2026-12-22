// The only bridge between the UI and the main process. API keys never cross it in plain text
// (the UI can set a key, but can only read whether one is set).
import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { Job, LogLine, NewJob, SecretName, Settings, StoryRequest } from "../shared/types";
import type { LyricLine, MusicProject, PostItem } from "../shared/music";

const api = {
  info: () => ipcRenderer.invoke("app:info"),
  logs: (): Promise<LogLine[]> => ipcRenderer.invoke("logs:get"),
  onLog: (cb: (l: LogLine) => void) => ipcRenderer.on("log", (_e, l) => cb(l)),

  getSettings: (): Promise<Settings> => ipcRenderer.invoke("settings:get"),
  setSettings: (p: Partial<Settings>): Promise<Settings> => ipcRenderer.invoke("settings:set", p),
  setKey: (which: SecretName, v: string): Promise<Settings> => ipcRenderer.invoke("settings:setKey", which, v),
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("dialog:folder"),
  pickImages: (): Promise<string[]> => ipcRenderer.invoke("dialog:images"),
  openPath: (p: string) => ipcRenderer.invoke("shell:open", p),
  showItem: (p: string) => ipcRenderer.invoke("shell:show", p),
  openUrl: (u: string) => ipcRenderer.invoke("shell:external", u),
  pickAudio: (): Promise<string | null> => ipcRenderer.invoke("dialog:audio"),
  pickLrc: (): Promise<string | null> => ipcRenderer.invoke("dialog:lrc"),
  pickImage: (): Promise<string | null> => ipcRenderer.invoke("dialog:image"),
  pickVideo: (): Promise<string | null> => ipcRenderer.invoke("dialog:video"),
  pathForFile: (f: File): string => webUtils.getPathForFile(f),

  flowOpen: () => ipcRenderer.invoke("flow:open"),
  flowStatus: () => ipcRenderer.invoke("flow:status"),
  flowInspect: () => ipcRenderer.invoke("flow:inspect"),

  queueList: (): Promise<Job[]> => ipcRenderer.invoke("queue:list"),
  queueAdd: (jobs: NewJob[]): Promise<Job[]> => ipcRenderer.invoke("queue:add", jobs),
  queueStart: () => ipcRenderer.invoke("queue:start"),
  queueStop: () => ipcRenderer.invoke("queue:stop"),
  queueCancel: (id: string) => ipcRenderer.invoke("queue:cancel", id),
  queueRetry: (id: string) => ipcRenderer.invoke("queue:retry", id),
  queueRemove: (id: string) => ipcRenderer.invoke("queue:remove", id),
  queueClearFinished: () => ipcRenderer.invoke("queue:clearFinished"),
  onQueue: (cb: (jobs: Job[]) => void) => ipcRenderer.on("queue:update", (_e, j) => cb(j)),

  storyGenerate: (r: StoryRequest) => ipcRenderer.invoke("story:generate", r),
  storyToQueue: (plan: unknown, dna?: string): Promise<Job[]> => ipcRenderer.invoke("story:toQueue", plan, dna),

  music: {
    list: (): Promise<{ id: string; title: string; createdAt: number; hasAudio: boolean; hasVideo: boolean }[]> => ipcRenderer.invoke("music:list"),
    get: (id: string): Promise<MusicProject> => ipcRenderer.invoke("music:get", id),
    create: (idea: string): Promise<MusicProject> => ipcRenderer.invoke("music:create", idea),
    patch: (id: string, p: Partial<MusicProject>): Promise<MusicProject> => ipcRenderer.invoke("music:patch", id, p),
    remove: (id: string) => ipcRenderer.invoke("music:remove", id),
    cancel: (id: string) => ipcRenderer.invoke("music:cancel", id),
    sunoSteps: (): Promise<string[]> => ipcRenderer.invoke("music:sunoSteps"),
    lyricStats: (t: string): Promise<{ words: number; sections: number; choruses: number; estMinutes: number }> => ipcRenderer.invoke("music:lyricStats", t),
    writeSong: (id: string, r: { idea: string; genre: string; mood: string; vocal: string; targetMinutes: number; characterDna?: string }): Promise<MusicProject> => ipcRenderer.invoke("music:writeSong", id, r),
    importAudio: (id: string, f: string): Promise<MusicProject> => ipcRenderer.invoke("music:importAudio", id, f),
    retempo: (id: string, f: 0.5 | 2): Promise<MusicProject> => ipcRenderer.invoke("music:retempo", id, f),
    syncLyrics: (id: string, mode: "ai" | "spread", text?: string): Promise<MusicProject> => ipcRenderer.invoke("music:syncLyrics", id, mode, text),
    setLyrics: (id: string, l: LyricLine[]): Promise<MusicProject> => ipcRenderer.invoke("music:setLyrics", id, l),
    importLrc: (id: string, f: string): Promise<MusicProject> => ipcRenderer.invoke("music:importLrc", id, f),
    exportLrc: (id: string): Promise<string> => ipcRenderer.invoke("music:exportLrc", id),
    addRefs: (id: string, f: string[]): Promise<MusicProject> => ipcRenderer.invoke("music:addRefs", id, f),
    removeRef: (id: string, f: string): Promise<MusicProject> => ipcRenderer.invoke("music:removeRef", id, f),
    plan: (id: string, ai: boolean): Promise<MusicProject> => ipcRenderer.invoke("music:plan", id, ai),
    images: (id: string, ids?: number[], force?: boolean): Promise<MusicProject> => ipcRenderer.invoke("music:images", id, ids, force),
    animate: (id: string, ids?: number[], force?: boolean): Promise<MusicProject> => ipcRenderer.invoke("music:animate", id, ids, force),
    lipSync: (id: string, ids?: number[]): Promise<MusicProject> => ipcRenderer.invoke("music:lipSync", id, ids),
    importVocals: (id: string, file: string): Promise<MusicProject> => ipcRenderer.invoke("music:importVocals", id, file),
    sceneMedia: (id: string, scene: number, kind: "image" | "clip", f: string): Promise<MusicProject> => ipcRenderer.invoke("music:sceneMedia", id, scene, kind, f),
    estimate: (id: string): Promise<string> => ipcRenderer.invoke("music:estimate", id),
    render: (id: string, q: "draft" | "final"): Promise<MusicProject> => ipcRenderer.invoke("music:render", id, q),
    queuePost: (id: string, kind: "full" | "hook"): Promise<PostItem> => ipcRenderer.invoke("music:queuePost", id, kind),
    onProject: (cb: (p: MusicProject) => void) => ipcRenderer.on("music:project", (_e, p) => cb(p)),
    onProgress: (cb: (p: { id: string; stage: string; done: number; total: number }) => void) => ipcRenderer.on("music:progress", (_e, p) => cb(p)),
  },
  posts: {
    list: (): Promise<PostItem[]> => ipcRenderer.invoke("posts:list"),
    update: (id: string, p: Partial<PostItem>): Promise<PostItem[]> => ipcRenderer.invoke("posts:update", id, p),
    approve: (id: string): Promise<PostItem[]> => ipcRenderer.invoke("posts:approve", id),
    reject: (id: string): Promise<PostItem[]> => ipcRenderer.invoke("posts:reject", id),
    remove: (id: string): Promise<PostItem[]> => ipcRenderer.invoke("posts:remove", id),
    onChange: (cb: (items: PostItem[]) => void) => ipcRenderer.on("music:posts", (_e, i) => cb(i)),
    fbCheck: (): Promise<{ id: string; name: string }> => ipcRenderer.invoke("fb:check"),
    times: (): Promise<{ label: string; iso: string }[]> => ipcRenderer.invoke("fb:times"),
  },
};

contextBridge.exposeInMainWorld("api", api);
export type Api = typeof api;
