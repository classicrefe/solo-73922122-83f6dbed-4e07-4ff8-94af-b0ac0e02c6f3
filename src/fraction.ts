/**
 * 精确分数（有理数）运算。
 * 所有刻度、速比、转角都用分数表示，对齿判断（差为整数）不引入浮点误差。
 * 内部用 bigint 存放分子/分母，恒为既约分数，分母恒正。
 */
export class Frac {
  private constructor(
    readonly n: bigint,
    readonly d: bigint,
  ) {}

  static of(n: bigint | number, d: bigint | number = 1): Frac {
    let nn = BigInt(n);
    let dd = BigInt(d);
    if (dd === 0n) throw new Error('分母不能为 0');
    if (dd < 0n) {
      nn = -nn;
      dd = -dd;
    }
    const g = gcd(absBig(nn), dd);
    return new Frac(nn / g, dd / g);
  }

  static zero(): Frac {
    return Frac.of(0);
  }

  static one(): Frac {
    return Frac.of(1);
  }

  /**
   * 解析用户输入：整数 "3"、小数 "0.75"、分数 "3/8"、"−7/2"。
   * 小数按字面精确转分数（0.375 = 375/1000 = 3/8）。
   */
  static parse(raw: string): Frac {
    const s = raw
      .trim()
      .replace(/[／⁄]/g, '/')
      .replace(/−/g, '-')
      .replace(/\s+/g, '');
    if (!s) throw new Error('空输入');
    let m: RegExpMatchArray | null;
    if ((m = s.match(/^([+-]?\d+)\/(\d+)$/))) {
      return Frac.of(BigInt(m[1]), BigInt(m[2]));
    }
    if ((m = s.match(/^([+-]?\d+)$/))) {
      return Frac.of(BigInt(m[1]));
    }
    if ((m = s.match(/^([+-]?)(\d*)\.(\d+)$/))) {
      const sign = m[1] === '-' ? -1n : 1n;
      const intPart = m[2] === '' ? 0n : BigInt(m[2]);
      const den = 10n ** BigInt(m[3].length);
      return Frac.of(sign * (intPart * den + BigInt(m[3])), den);
    }
    throw new Error(`无法解析「${raw}」，请填整数、小数或 a/b 形式的分数`);
  }

  add(o: Frac): Frac {
    return Frac.of(this.n * o.d + o.n * this.d, this.d * o.d);
  }

  sub(o: Frac): Frac {
    return Frac.of(this.n * o.d - o.n * this.d, this.d * o.d);
  }

  mul(o: Frac): Frac {
    return Frac.of(this.n * o.n, this.d * o.d);
  }

  div(o: Frac): Frac {
    if (o.n === 0n) throw new Error('除以 0');
    return Frac.of(this.n * o.d, this.d * o.n);
  }

  neg(): Frac {
    return Frac.of(-this.n, this.d);
  }

  isZero(): boolean {
    return this.n === 0n;
  }

  isInt(): boolean {
    return this.d === 1n;
  }

  sign(): number {
    return this.n > 0n ? 1 : this.n < 0n ? -1 : 0;
  }

  cmp(o: Frac): number {
    const diff = this.n * o.d - o.n * this.d;
    return diff > 0n ? 1 : diff < 0n ? -1 : 0;
  }

  lt(o: Frac): boolean {
    return this.cmp(o) < 0;
  }

  ge(o: Frac): boolean {
    return this.cmp(o) >= 0;
  }

  /** 不小于自身的最小整数 */
  ceil(): bigint {
    const q = this.n / this.d;
    const r = this.n % this.d;
    if (r === 0n) return q;
    return this.n > 0n ? q + 1n : q;
  }

  /** 不大于自身的最大整数 */
  floor(): bigint {
    const q = this.n / this.d;
    const r = this.n % this.d;
    if (r === 0n) return q;
    return this.n > 0n ? q : q - 1n;
  }

  /** 小数部分，落在 [0, 1) */
  fracPart(): Frac {
    return this.sub(Frac.of(this.floor()));
  }

  toString(): string {
    if (this.d === 1n) return this.n.toString();
    return `${this.n}/${this.d}`;
  }

  /** 带号显示，正数前加 +，用于转角 */
  toSignedString(): string {
    return this.n > 0n ? `+${this.toString()}` : this.toString();
  }

  toDecimal(places = 4): string {
    const v = Number(this.n) / Number(this.d);
    let s = v.toFixed(places);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s;
  }
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

function absBig(a: bigint): bigint {
  return a < 0n ? -a : a;
}
