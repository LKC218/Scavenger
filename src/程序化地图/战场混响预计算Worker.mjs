import { fillAirspaceThunderIR } from '../音效索引/机炮物理声学引擎.mjs';

// 只计算战场共享的空间响应，Worker 不创建音频上下文，也不产生武器声源。
self.onmessage = ({ data:{ frames, sampleRate } }) => {
  const left = new Float32Array(frames), right = new Float32Array(frames);
  fillAirspaceThunderIR(left, right, sampleRate);
  self.postMessage([left,right], [left.buffer,right.buffer]);
};
