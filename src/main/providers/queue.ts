/** Tiny counting semaphore so we never exceed the configured concurrency to providers. */
export class Semaphore {
  private queue: Array<() => void> = []
  private active = 0
  constructor(private max: number) {}

  async acquire(): Promise<() => void> {
    if (this.active < this.max) {
      this.active++
      return () => this.release()
    }
    return new Promise((resolve) => {
      this.queue.push(() => {
        this.active++
        resolve(() => this.release())
      })
    })
  }

  private release(): void {
    this.active--
    const next = this.queue.shift()
    if (next) next()
  }
}

let sem = new Semaphore(2)
export function configureConcurrency(max: number): void {
  sem = new Semaphore(Math.max(1, max))
}
export function outboundSemaphore(): Semaphore {
  return sem
}
