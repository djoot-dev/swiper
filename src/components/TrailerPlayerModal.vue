<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { motion } from 'motion-v'
import { X, ExternalLink } from 'lucide-vue-next'

const props = defineProps<{
  trailerKey: string
  title: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const embedUrl = computed(
  () =>
    `https://www.youtube-nocookie.com/embed/${encodeURIComponent(props.trailerKey)}?autoplay=1&rel=0&modestbranding=1&playsinline=1`
)
const youtubeUrl = computed(
  () => `https://www.youtube.com/watch?v=${encodeURIComponent(props.trailerKey)}`
)

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown, true))
onUnmounted(() => window.removeEventListener('keydown', onKeyDown, true))
</script>

<template>
  <motion.div
    :initial="{ opacity: 0 }"
    :animate="{ opacity: 1 }"
    :exit="{ opacity: 0 }"
    :transition="{ duration: 0.18 }"
    class="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-black/92 px-3 py-6 backdrop-blur-md"
    @click.stop="emit('close')"
  >
    <motion.div
      :initial="{ scale: 0.94, opacity: 0, y: 12 }"
      :animate="{ scale: 1, opacity: 1, y: 0 }"
      :exit="{ scale: 0.95, opacity: 0, y: 10 }"
      :transition="{ type: 'spring', stiffness: 320, damping: 28 }"
      class="w-full max-w-2xl space-y-3"
      @click.stop
    >
      <div class="flex items-center justify-between gap-3 px-1">
        <div class="min-w-0">
          <p class="text-[10px] font-semibold uppercase tracking-wider text-amber-400">
            Trailer
          </p>
          <h3 class="truncate text-sm font-bold text-white">{{ title }}</h3>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <a
            :href="youtubeUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2.5 py-1.5 text-[11px] font-medium text-zinc-100 transition hover:bg-white/20"
          >
            YouTube
            <ExternalLink class="h-3 w-3" />
          </a>
          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
            aria-label="Close trailer"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
      </div>

      <div
        class="surface-glass relative aspect-video w-full overflow-hidden rounded-2xl border border-white/15 bg-zinc-950 shadow-2xl"
      >
        <iframe
          :src="embedUrl"
          :title="`${title} trailer`"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          allowfullscreen
          class="h-full w-full border-0"
        />
      </div>
    </motion.div>
  </motion.div>
</template>
