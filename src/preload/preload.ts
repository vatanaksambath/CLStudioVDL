// The only bridge between the UI and the main process. API keys never cross it in plain text
// (the UI can set a key, but can only read whether one is set).
import { contextBridge, ipcRenderer } from "electron";
import type { Job, LogLine, NewJob, Settings, StoryRequest } from "../shared/types";

const api = {
  info: () => ipcRenderer.invoke("app:info"),
  logs: (): Promise<LogLine[]> => ipcRenderer.invoke("logs:get"),
  onLog: (cb: (l: LogLine) => void) => ipcRenderer.on("log", (_e, l) => cb(l)),

  getSettings: (): Promise<Settings> => ipcRenderer.invoke("settings:get"),
  setSettings: (p: Partial<Settings>): Promise<Settings> => ipcRenderer.invoke("settings:set", p),
  setKey: (which: "gemini" | "claude", v: string): Promise<Settings> => ipcRenderer.invoke("settings:setKey", which, v),
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("dialog:folder"),
  pickImages: (): Promise<string[]> => ipcRenderer.invoke("dialog:images"),
  openPath: (p: string) => ipcRenderer.invoke("shell:open", p),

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
};

contextBridge.exposeInMainWorld("api", api);
export type Api = typeof api;
