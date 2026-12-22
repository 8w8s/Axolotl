self.addEventListener("message", (event) => {
  if (event.data === "worker-request") self.postMessage("worker-ok");
});
