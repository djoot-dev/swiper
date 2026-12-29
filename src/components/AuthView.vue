<script setup lang="ts">
import { ref } from 'vue'
import { motion } from 'motion-v'
import { Sparkles, ArrowRight, Loader2, Mail } from 'lucide-vue-next'
import { supabase } from '../lib/supabase'
import {
  APP_BUILD_TIME,
  APP_SEMVER,
  APP_VERSION_LABEL,
  formatBuildTime,
} from '../lib/version'

const buildTooltip = `Built ${formatBuildTime(APP_BUILD_TIME)} · v${APP_SEMVER}`

const emit = defineEmits<{
  (e: 'authenticated'): void
}>()

const mode = ref<'signin' | 'signup' | 'magic' | 'forgot'>('signin')
const displayName = ref('')
const email = ref('')
const password = ref('')
const loading = ref(false)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)

function switchMode(next: 'signin' | 'signup' | 'magic' | 'forgot') {
  mode.value = next
  error.value = null
  notice.value = null
}

async function submit() {
  error.value = null
  notice.value = null
  const cleanEmail = email.value.trim()
  if (!cleanEmail) {
    error.value = 'Enter a valid email address.'
    return
  }
  if ((mode.value === 'signin' || mode.value === 'signup') && password.value.length < 6) {
    error.value = 'Password must be at least 6 characters.'
    return
  }

  loading.value = true
  try {
    if (mode.value === 'forgot') {
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: window.location.origin,
      })
      if (resetErr) throw resetErr
      notice.value = 'Check your email for a password reset link.'
      return
    }

    if (mode.value === 'magic') {
      const { error: otpErr } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: { emailRedirectTo: window.location.origin },
      })
      if (otpErr) throw otpErr
      notice.value = 'Magic link sent! Open the email on this device to sign in.'
      return
    }

    if (mode.value === 'signup') {
      const cleanedName = displayName.value.trim()
      const { data, error: signUpErr } = await supabase.auth.signUp({
        email: cleanEmail,
        password: password.value,
        ...(cleanedName
          ? { options: { data: { display_name: cleanedName } } }
          : {}),
      })
      if (signUpErr) throw signUpErr
      if (data.session) {
        emit('authenticated')
      } else {
        notice.value =
          'Account created! Check your email to confirm, then sign in.'
        mode.value = 'signin'
      }
    } else {
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: password.value,
      })
      if (signInErr) throw signInErr
      emit('authenticated')
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Authentication failed.'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div
    class="relative flex min-h-full flex-col items-center justify-center overflow-hidden bg-zinc-950 px-5 py-10"
  >
    <!-- Ambient glow -->
    <div
      class="pointer-events-none absolute -top-24 left-1/2 h-80 w-80 -translate-x-1/2 rounded-full bg-amber-500/15 blur-3xl"
    />
    <div
      class="pointer-events-none absolute -bottom-24 right-0 h-72 w-72 rounded-full bg-rose-600/12 blur-3xl"
    />

    <motion.div
      :initial="{ opacity: 0, y: 18 }"
      :animate="{ opacity: 1, y: 0 }"
      :transition="{ type: 'spring', stiffness: 260, damping: 24 }"
      class="relative z-10 w-full max-w-sm"
    >
      <!-- Brand -->
      <div class="mb-8 flex flex-col items-center text-center">
        <img
          src="/icon-192.png"
          alt="Swiper logo"
          class="mb-4 h-16 w-16 rounded-2xl border border-amber-400/25 shadow-lg shadow-amber-500/15"
        />
        <h1 class="text-3xl font-bold tracking-tight text-white">Swiper</h1>
        <p class="mt-2 max-w-[260px] text-sm text-zinc-400">
          Swipe movies &amp; series to build your personal and shared taste
          engine.
        </p>
      </div>

      <!-- Card -->
      <div
        class="rounded-3xl border border-white/10 bg-zinc-900/80 p-6 shadow-2xl backdrop-blur-xl"
      >
        <div
          v-if="mode === 'signin' || mode === 'signup'"
          class="mb-5 grid grid-cols-2 rounded-2xl bg-zinc-950/80 p-1 text-sm font-medium"
        >
          <button
            type="button"
            class="relative rounded-xl py-2 transition"
            :class="mode === 'signin' ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'"
            @click="switchMode('signin')"
          >
            <motion.span
              v-if="mode === 'signin'"
              layout-id="auth-mode-pill"
              :transition="{ type: 'spring', stiffness: 420, damping: 32 }"
              class="absolute inset-0 rounded-xl bg-zinc-800 shadow"
            />
            <span class="relative z-10">Sign in</span>
          </button>
          <button
            type="button"
            class="relative rounded-xl py-2 transition"
            :class="mode === 'signup' ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'"
            @click="switchMode('signup')"
          >
            <motion.span
              v-if="mode === 'signup'"
              layout-id="auth-mode-pill"
              :transition="{ type: 'spring', stiffness: 420, damping: 32 }"
              class="absolute inset-0 rounded-xl bg-zinc-800 shadow"
            />
            <span class="relative z-10">Create account</span>
          </button>
        </div>

        <div v-else class="mb-4 flex items-center justify-between">
          <h2 class="text-sm font-semibold text-white">
            {{ mode === 'magic' ? 'Sign in with magic link' : 'Reset your password' }}
          </h2>
          <button
            type="button"
            class="text-xs font-medium text-amber-300 hover:underline"
            @click="switchMode('signin')"
          >
            Back
          </button>
        </div>

        <form class="space-y-4" @submit.prevent="submit">
          <div v-if="mode === 'signup'">
            <label
              for="auth-name"
              class="mb-1.5 block text-xs font-medium text-zinc-400"
              >Name <span class="text-zinc-600">(optional)</span></label
            >
            <input
              id="auth-name"
              v-model="displayName"
              type="text"
              autocomplete="name"
              maxlength="40"
              placeholder="How others see you"
              class="w-full rounded-xl border border-white/10 bg-zinc-950/70 px-3.5 py-3 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-amber-400/60 focus:ring-2 focus:ring-amber-400/20"
            />
          </div>

          <div>
            <label
              for="auth-email"
              class="mb-1.5 block text-xs font-medium text-zinc-400"
              >Email</label
            >
            <input
              id="auth-email"
              v-model="email"
              type="email"
              autocomplete="email"
              required
              placeholder="you@example.com"
              class="w-full rounded-xl border border-white/10 bg-zinc-950/70 px-3.5 py-3 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-amber-400/60 focus:ring-2 focus:ring-amber-400/20"
            />
          </div>

          <div v-if="mode === 'signin' || mode === 'signup'">
            <div class="mb-1.5 flex items-center justify-between">
              <label
                for="auth-password"
                class="block text-xs font-medium text-zinc-400"
                >Password</label
              >
              <button
                v-if="mode === 'signin'"
                type="button"
                class="text-[11px] font-medium text-zinc-400 transition hover:text-amber-300"
                @click="switchMode('forgot')"
              >
                Forgot password?
              </button>
            </div>
            <input
              id="auth-password"
              v-model="password"
              type="password"
              :autocomplete="mode === 'signup' ? 'new-password' : 'current-password'"
              required
              minlength="6"
              placeholder="••••••••"
              class="w-full rounded-xl border border-white/10 bg-zinc-950/70 px-3.5 py-3 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-amber-400/60 focus:ring-2 focus:ring-amber-400/20"
            />
          </div>

          <p
            v-if="error"
            class="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
          >
            {{ error }}
          </p>

          <p
            v-if="notice"
            class="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
          >
            {{ notice }}
          </p>

          <button
            type="submit"
            :disabled="loading"
            class="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 px-4 py-3 text-sm font-semibold text-zinc-950 shadow-lg shadow-amber-500/20 transition hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
          >
            <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
            <template v-else>
              <Mail v-if="mode === 'magic' || mode === 'forgot'" class="h-4 w-4" />
              <span>
                {{
                  mode === 'signin'
                    ? 'Continue'
                    : mode === 'signup'
                      ? 'Start swiping'
                      : mode === 'magic'
                        ? 'Send magic link'
                        : 'Send reset link'
                }}
              </span>
              <ArrowRight v-if="mode === 'signin' || mode === 'signup'" class="h-4 w-4" />
            </template>
          </button>
        </form>

        <button
          v-if="mode === 'signin'"
          type="button"
          class="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] py-2.5 text-xs font-medium text-zinc-300 transition hover:bg-white/[0.07]"
          @click="switchMode('magic')"
        >
          <Mail class="h-3.5 w-3.5 text-amber-300" />
          Sign in with email magic link
        </button>
      </div>

      <div
        class="mt-6 flex items-center justify-center gap-2 text-xs text-zinc-500"
      >
        <Sparkles class="h-3.5 w-3.5 text-amber-400" />
        <span>Personal taste stays private · Shared spaces sync live</span>
      </div>
      <p
        class="mt-2 text-center font-mono text-[10px] text-zinc-600"
        :title="buildTooltip"
      >
        Swiper {{ APP_VERSION_LABEL }}
      </p>
    </motion.div>
  </div>
</template>
