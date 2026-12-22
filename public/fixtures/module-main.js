import { moduleValue } from "./module.js";

try {
  const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  const timer = setTimeout(() => {
    window.axolotlPublish("fidelity-module-worker", { pass: false, actual: { module: moduleValue, worker: "timeout" } });
    worker.terminate();
  }, 3000);
  worker.addEventListener("message", (event) => {
    clearTimeout(timer);
    const actual = { module: moduleValue, worker: event.data };
    window.axolotlPublish("fidelity-module-worker", { pass: actual.module === "module-ok" && actual.worker === "worker-ok", actual });
    worker.terminate();
  });
  worker.addEventListener("error", (event) => {
    clearTimeout(timer);
    window.axolotlPublish("fidelity-module-worker", { pass: false, actual: { module: moduleValue, worker: event.message } });
  });
  worker.postMessage("worker-request");
} catch (error) {
  window.axolotlPublish("fidelity-module-worker", { pass: false, actual: { error: String(error) } });
}
