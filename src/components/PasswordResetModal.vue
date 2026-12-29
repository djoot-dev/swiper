<script setup lang="ts">
import { ref } from 'vue'
import { motion } from 'motion-v'
import { KeyRound, X } from 'lucide-vue-next'
import { supabase } from '../lib/supabase'

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'updated'): void
}>()

const newPassword = ref('')
const resettingPassword = ref(false)
const resetPasswordError = ref<string | null>(null)

async function submitNewPassword() {
  resetPasswordError.value = null
  if (newPassword.value.length < 6) {
    resetPasswordError.value = 'Password must be at least 6 characters.'
    return
  }
  resettingPassword.value = true
  try {
    const { error } = await supabase.auth.updateUser({ password: newPassword.value })
    if (error) throw error
    newPassword.value = ''
    emit('updated')
    emit('close')
  } catch (e) {
    resetPasswordError.value =
      e instanceof Error ? e.message : 'Could not update password.'
  } finally {
    resettingPassword.value = false
  }
}
</script>

<template>
  <motion.div
    :initial="{ opacity: 0 }"
    :animate="{ opacity: 1 }"
    :exit="{ opacity: 0 }"
    :transition="{ duration: 0.18 }"
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-5 backdrop-blur-md"
  >
    <motion.form
      :initial="{ scale: 0.92, opacity: 0, y: 12 }"
      :animate="{ scale: 1, opacity: 1, y: 0 }"
      :exit="{ scale: 0.94, opacity: 0, y: 10 }"
      :transition="{ type: 'spring', stiffness: 320, damping: 28 }"
      class="surface-glass w-full max-w-xs space-y-4 rounded-[28px] border border-white/10 bg-zinc-900 p-6 shadow-2xl"
      @submit.prevent="submitNewPassword"
    >
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2 text-amber-400">
          <KeyRound class="h-4 w-4" />
          <h3 class="text-sm font-bold text-white">Set new password</h3>
        </div>
        <button
          type="button"
          class="text-zinc-400 hover:text-white"
          @click="emit('close')"
        >
          <X class="h-4 w-4" />
        </button>
      </div>
      <input
        v-model="newPassword"
        type="password"
        minlength="6"
        required
        placeholder="New password (6+ chars)"
        class="w-full rounded-xl border border-white/10 bg-zinc-950/70 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 outline-none focus:border-amber-400/60"
      />
      <p v-if="resetPasswordError" class="text-xs text-rose-300">
        {{ resetPasswordError }}
      </p>
      <button
        type="submit"
        :disabled="resettingPassword"
        class="w-full rounded-xl bg-amber-400 py-2.5 text-sm font-semibold text-zinc-950 disabled:opacity-50"
      >
        {{ resettingPassword ? 'Saving…' : 'Update password' }}
      </button>
    </motion.form>
  </motion.div>
</template>
