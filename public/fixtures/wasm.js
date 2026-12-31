(async () => {
  try {
    const bytes = new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,127,3,2,1,0,7,10,1,6,97,110,115,119,101,114,0,0,10,6,1,4,0,65,42,11]);
    const module = await WebAssembly.instantiate(bytes);
    const answer = module.instance.exports.answer();
    const streamed = await WebAssembly.instantiateStreaming(fetch("./answer.wasm"));
    const streamedAnswer = streamed.instance.exports.answer();
    window.axolotlPublish("fidelity-wasm", { pass: answer === 42 && streamedAnswer === 42, actual: { answer, streamedAnswer } });
  } catch (error) {
    window.axolotlPublish("fidelity-wasm", { pass: false, actual: { error: String(error) } });
  }
})();
