import si from 'systeminformation'
import type { GpuInfo } from '@shared/types'

/** Detect the strongest GPU and its VRAM (MB). Falls back gracefully on headless/CI. */
export async function detectGpu(): Promise<GpuInfo> {
  try {
    const g = await si.graphics()
    const controllers = g.controllers ?? []
    let best: GpuInfo = { vendor: 'unknown', model: 'unknown', vramMb: 0 }
    for (const c of controllers) {
      const vramMb = typeof c.vram === 'number' ? c.vram : 0
      if (vramMb >= best.vramMb) {
        best = { vendor: c.vendor ?? 'unknown', model: c.model ?? 'unknown', vramMb }
      }
    }
    return best
  } catch {
    return { vendor: 'unknown', model: 'unknown', vramMb: 0 }
  }
}
