import type { KodaApi } from '@shared/api'

declare global {
  interface Window {
    koda: KodaApi
  }
}

export {}
