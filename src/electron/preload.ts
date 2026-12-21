import { contextBridge, ipcRenderer } from "electron";

// the page is an ordinary web page; this is all it can ask of the desktop

contextBridge.exposeInMainWorld("viewerShell", {
  showInFolder: (id: string, version: number) => ipcRenderer.invoke("show-in-folder", id, version),
});
