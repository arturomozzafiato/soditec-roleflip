// AudioWorklet runs in a 16 kHz audio context. 40ms frames (640 samples = 1280 bytes) minimize streaming latency.
class FeinPCM extends AudioWorkletProcessor {
  constructor() { super(); this.data = new ArrayBuffer(1280); this.view = new DataView(this.data); this.position = 0; }
  process(inputs) {
    const samples = inputs[0] && inputs[0][0];
    if (!samples) return true;
    for (const sample of samples) {
      const clamped = Math.max(-1, Math.min(1, sample));
      this.view.setInt16(this.position*2, Math.round(clamped*(clamped<0?32768:32767)), true);
      if (++this.position === 640) {
        this.port.postMessage(this.data,[this.data]); this.data = new ArrayBuffer(1280); this.view = new DataView(this.data); this.position = 0;
      }
    }
    return true;
  }
}
registerProcessor('fein-pcm',FeinPCM);

