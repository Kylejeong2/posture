import type { PostureApi } from '../../preload/index'

declare global {
  interface Window {
    posture: PostureApi
  }
}

export {}
