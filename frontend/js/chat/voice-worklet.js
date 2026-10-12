/* 소리 모으는 작업 공간(AudioWorklet). VoiceInput 이 audioWorklet.addModule 로 따로 읽는다.
   128칸씩 오는 소리를 2048칸으로 묶어 화면 쪽에 넘긴다. */
class VoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(2048);
    this.used = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel)
      for (let i = 0; i < channel.length; i++) {
        this.buffer[this.used++] = channel[i];
        if (this.used === this.buffer.length) {
          this.port.postMessage(this.buffer, [this.buffer.buffer]);
          this.buffer = new Float32Array(2048);
          this.used = 0;
        }
      }
    return true;
  }
}
registerProcessor('voice-capture', VoiceCapture);
