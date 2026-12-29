import { onUnmounted, ref } from 'vue'

export interface ToastState {
  kind: 'ok' | 'err'
  text: string
  actionLabel?: string
  onAction?: () => void
}

export function useToast() {
  const toast = ref<ToastState | null>(null)
  let toastTimer: ReturnType<typeof setTimeout> | null = null

  function showToast(
    text: string,
    kind: 'ok' | 'err' = 'ok',
    action?: { label: string; handler: () => void }
  ) {
    toast.value = {
      kind,
      text,
      actionLabel: action?.label,
      onAction: action?.handler,
    }
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      toast.value = null
    }, action ? 4200 : 3000)
  }

  function triggerToastAction() {
    const fn = toast.value?.onAction
    toast.value = null
    if (toastTimer) {
      clearTimeout(toastTimer)
      toastTimer = null
    }
    if (fn) fn()
  }

  onUnmounted(() => {
    if (toastTimer) clearTimeout(toastTimer)
  })

  return {
    toast,
    showToast,
    triggerToastAction,
  }
}
