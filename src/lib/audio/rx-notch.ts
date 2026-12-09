// A delayed linear predictor cancels periodic carriers. A longer delay
// decorrelates broadband speech and noise from the reference taps.
export class RxNotch {
  private history = new Float32Array(4096);
  private weights = new Float64Array(32);
  private index = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private frequency = 0;
  private auto = false;
  private cosine = 0;
  private radius = 0;
  private delay: number;

  private rate: number;

  constructor(rate: number) {
    this.rate = rate;
    this.delay = Math.min(3900, Math.round(rate * 0.012));
  }

  configure(auto: boolean, frequency: number) {
    this.auto = auto;
    this.frequency = Math.max(0, Math.min(this.rate * 0.45, frequency));
    this.cosine = Math.cos(2 * Math.PI * this.frequency / this.rate);
    this.radius = Math.exp(-Math.PI * 45 / this.rate);
    this.weights.fill(0);
    this.history.fill(0);
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }

  process(block: Float32Array) {
    if (!this.auto && !this.frequency) return;
    for (let i = 0; i < block.length; i++) {
      let x = block[i];
      if (this.frequency) {
        const y = x - 2*this.cosine*this.x1 + this.x2 +
          2*this.radius*this.cosine*this.y1 - this.radius**2*this.y2;
        this.x2 = this.x1; this.x1 = x;
        this.y2 = this.y1; this.y1 = y;
        x = y;
      }
      if (this.auto) {
        this.history[this.index] = x;
        const start = this.index - this.delay;
        let predicted = 0, power = 0.00001;
        for (let j = 0; j < this.weights.length; j++) {
          const tap = this.history[(start-j) & 4095];
          predicted += this.weights[j] * tap;
          power += tap*tap;
        }
        x -= predicted;
        const step = 0.012 * x / power;
        for (let j = 0; j < this.weights.length; j++) {
          this.weights[j] = 0.99999*this.weights[j] + step*this.history[(start-j) & 4095];
        }
        this.index = (this.index+1) & 4095;
      }
      block[i] = x;
    }
  }
}
