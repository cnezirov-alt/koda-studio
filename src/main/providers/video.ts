import type { AppConfig, VideoRouting } from '@shared/types'
import { detectGpu } from '../gpu'
import { hasKey } from '../security/keyStore'

/**
 * Decide how video generation runs on THIS machine:
 *  - GPU with >= minVram  -> recommend self-hosting an open video model.
 *  - otherwise             -> route to a cloud provider (free daily credit,
 *                             watermark/limits shown honestly).
 * Never claims "fully free/unlimited".
 */
export async function decideVideoRouting(cfg: AppConfig): Promise<VideoRouting> {
  const gpu = await detectGpu()
  const minVramMb = cfg.segments.video.selfHost.minVramGb * 1024

  if (gpu.vramMb >= minVramMb) {
    return {
      mode: 'self-host',
      reason: `GPU aşkarlandı: ${gpu.model} (${Math.round(gpu.vramMb / 1024)} GB VRAM) ≥ ${cfg.segments.video.selfHost.minVramGb} GB.`,
      gpu,
      watermark: false,
      instructions:
        cfg.segments.video.selfHost.note +
        ' ComfyUI və ya Diffusers ilə modeli lokal serve et; tətbiq lokal endpoint-ə qoşulacaq (su nişanı yoxdur).'
    }
  }

  // Not enough VRAM -> cloud. Pick first cloud provider that has a key.
  for (const cloud of cfg.segments.video.cloud) {
    const provider = cfg.providers[cloud.provider]
    if (!provider) continue
    if (await hasKey(provider.keyRef)) {
      return {
        mode: 'cloud',
        reason: `Kifayət qədər VRAM yoxdur (${Math.round(gpu.vramMb / 1024)} GB < ${cfg.segments.video.selfHost.minVramGb} GB). Cloud provayderə keçilir.`,
        gpu,
        provider: provider.id,
        watermark: Boolean(provider.watermark),
        instructions: `${provider.label}: ${cloud.note} Açar Settings-də daxil edilir. ${provider.keyInstructions}`
      }
    }
  }

  // No usable cloud key yet.
  const first = cfg.segments.video.cloud[0]
  const provider = first ? cfg.providers[first.provider] : undefined
  return {
    mode: 'unavailable',
    reason: `Kifayət qədər VRAM yoxdur (${Math.round(gpu.vramMb / 1024)} GB) və heç bir cloud video açarı təyin edilməyib.`,
    gpu,
    watermark: provider ? Boolean(provider.watermark) : true,
    instructions: provider
      ? `Video üçün Settings-də ${provider.label} açarını əlavə et. ${provider.keyInstructions} (${first?.note ?? ''})`
      : 'Konfiqdə cloud video provayderi tapılmadı.'
  }
}
