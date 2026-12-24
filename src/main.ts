import "./ui/style.css";
import { Presenter } from "./app/presenter";
import { canvasProbes } from "./app/support";
import type { Host } from "./host/host";

async function start() {
  const host: Host = __MOCK__ ? (await import("./host/mock")).mockHost : (await import("./host/tauri")).tauriHost;
  const [init, probes] = await Promise.all([host.init(), canvasProbes()]);
  const presenter = new Presenter(host, init, probes);
  presenter.mount(document.body);
  await host.listen((e) => presenter.send(e));
  presenter.start(init);
}

void start();
