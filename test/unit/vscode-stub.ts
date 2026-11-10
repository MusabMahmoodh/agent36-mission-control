// Minimal stand-in for the `vscode` module so pure logic can be unit-tested in plain Node.
export class EventEmitter<T> {
  private l: ((e: T) => void)[] = [];
  event = (fn: (e: T) => void) => {
    this.l.push(fn);
    return { dispose: () => (this.l = this.l.filter((x) => x !== fn)) };
  };
  fire(e: T) {
    this.l.forEach((f) => f(e));
  }
  dispose() {}
}
export const workspace = { getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) };
export const window = {};
export class Memento {
  private m = new Map<string, unknown>();
  get<T>(k: string, d?: T): T {
    return (this.m.has(k) ? this.m.get(k) : d) as T;
  }
  update(k: string, v: unknown) {
    this.m.set(k, v);
    return Promise.resolve();
  }
}
