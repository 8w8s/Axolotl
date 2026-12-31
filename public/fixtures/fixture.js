(() => {
  const runId = new URLSearchParams(location.search).get("axolotl-run") || "";
  const results = {};
  Object.defineProperty(window, "__axolotlResults", { value: results, configurable: true });
  window.axolotlPublish = (id, value) => {
    results[id] = value;
    const nodes = document.querySelectorAll("script[data-axolotl-result]");
    let node = Array.from(nodes).find((candidate) => candidate.dataset.axolotlResult === id);
    if (!node) {
      node = document.createElement("script");
      node.type = "application/json";
      node.dataset.axolotlResult = id;
      document.documentElement.appendChild(node);
    }
    node.textContent = JSON.stringify(value);
    if (window.parent !== window) {
      window.parent.postMessage({ source: "axolotl-fixture", id, value, runId }, "*");
    }
  };
  // Undo a fixture's pushState so Back leaves the app at once. The Navigation API only
  // ever steps this frame back, so it cannot navigate the host page.
  window.axolotlRewind = () => new Promise((resolve) => {
    if (!window.navigation?.canGoBack) return resolve();
    setTimeout(resolve, 500);
    window.navigation.back().finished.then(resolve, resolve);
  });
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.source !== "axolotl-fixture" || typeof data.id !== "string") return;
    const value = data.value && typeof data.value === "object"
      ? { ...data.value, messageOrigin: event.origin }
      : { value: data.value, messageOrigin: event.origin };
    window.axolotlPublish(data.id, value);
  });
})();
