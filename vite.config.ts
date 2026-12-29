import { execSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin, type ResolvedConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

function readPackageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')) as {
      version?: string
    }
    return pkg.version?.trim() || '1.0.0'
  } catch {
    return '1.0.0'
  }
}

function resolveCommitSha(): string {
  const envSha =
    process.env.CF_PAGES_COMMIT_SHA ||
    process.env.WORKERS_CI_COMMIT_SHA ||
    process.env.GITHUB_SHA
  if (envSha?.trim()) {
    return envSha.trim().slice(0, 7)
  }
  try {
    const gitSha = execSync('git rev-parse --short=7 HEAD', {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim()
    if (gitSha) return gitSha.slice(0, 7)
  } catch {
    // Ignore when git is unavailable (e.g., archive builds)
  }
  return 'dev'
}

function formatCalVerUtc(date: Date): string {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}.${month}.${day}`
}

const semver = readPackageVersion()
const commitSha = resolveCommitSha()
const buildDate = new Date()
const buildTime = buildDate.toISOString()
const calver = formatCalVerUtc(buildDate)
const buildId = `${calver}-${commitSha}`

function injectSwVersion(versionId: string): Plugin {
  let resolvedConfig: ResolvedConfig
  return {
    name: 'inject-sw-version',
    apply: 'build',
    configResolved(config) {
      resolvedConfig = config
    },
    closeBundle() {
      const swPath = resolve(resolvedConfig.root, resolvedConfig.build.outDir, 'sw.js')
      if (!existsSync(swPath)) return
      const content = readFileSync(swPath, 'utf8')
      if (!content.includes('__SWIPER_BUILD_VERSION__')) {
        throw new Error(
          `Expected __SWIPER_BUILD_VERSION__ placeholder in ${swPath} but none was found.`
        )
      }
      const updated = content.replaceAll('__SWIPER_BUILD_VERSION__', versionId)
      writeFileSync(swPath, updated, 'utf8')
    },
  }
}

export default defineConfig({
  plugins: [vue(), tailwindcss(), injectSwVersion(buildId)],
  define: {
    __APP_VERSION__: JSON.stringify(calver),
    __APP_COMMIT_SHA__: JSON.stringify(commitSha),
    __APP_BUILD_TIME__: JSON.stringify(buildTime),
    __APP_BUILD_ID__: JSON.stringify(buildId),
    __APP_SEMVER__: JSON.stringify(semver),
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-supabase',
              test: /node_modules[\\/]@supabase[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-motion',
              test: /node_modules[\\/](motion-v|framer-motion|motion-dom|motion-utils)[\\/]/,
              priority: 15,
            },
            {
              name: 'vendor-vue',
              test: /node_modules[\\/](vue|@vue)[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
  },
})
