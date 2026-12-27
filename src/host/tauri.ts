import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Host } from "./host";

export const tauriHost: Host = {
  init: () => invoke("init"),
  async listen(on) {
    await Promise.all([
      listen<{ visible: boolean; focused: boolean }>("summoned", (e) => on({ type: "summoned", ...e.payload })),
      listen("opened", () => on({ type: "opened" })),
      listen("open-settings", () => on({ type: "openSettings" })),
      listen("close-requested", () => on({ type: "closeRequested" })),
      listen("deactivated", () => on({ type: "deactivated" })),
      listen("escape", () => on({ type: "escape" })),
      listen<string>("update-ready", (e) => on({ type: "updateReady", version: e.payload })),
    ]);
  },
  show: (focus) => invoke("show_window", { focus }),
  hide: () => invoke("hide_window"),
  search: (query) => invoke("search", { query }),
  searchMeaning: (query) => invoke("search_meaning", { query }),
  copy: (char, insert) => invoke("copy", { char, insert }),
  saveSettings: (settings) => invoke("save_settings", { settings }),
  pauseShortcut: (paused) => invoke("pause_shortcut", { paused }),
  saveKey: (key) => invoke("save_key", { key }),
  removeKey: () => invoke("remove_key"),
  testKey: () => invoke("test_key"),
  addHistory: (query) => invoke("add_history", { query }),
  removeHistory: (query) => invoke("remove_history", { query }),
  clear: (what) => invoke("clear", { what }),
  applyUpdate: () => invoke("apply_update"),
  openLink: (link) => invoke("open_link", { link }),
};
