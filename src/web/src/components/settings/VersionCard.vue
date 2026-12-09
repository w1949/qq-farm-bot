<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

const emit = defineEmits<{ notify: [message: string, type?: 'primary' | 'danger'] }>()

const loading = ref(true)
const checking = ref(false)
const installing = ref(false)
const saving = ref(false)

const currentVersion = ref('')
const canInstall = ref(false)
const platform = ref('')
const autoInstall = ref(false)

const remote = ref<any>(null)
const lastError = ref('')
const progress = ref<any>(null)
let pollTimer: any = null

const remoteBadge = computed(() => {
  if (checking.value) return { text: '检查中', color: 'text-gray-500' }
  if (!remote.value) return { text: '未检查', color: 'text-gray-500' }
  return remote.value.hasUpdate
    ? { text: `可更新到 ${remote.value.version}`, color: 'text-green-600' }
    : { text: '已是最新版本', color: 'text-gray-500' }
})

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/**
 * 版本号即发布时间：202611241814 = 2026-11-24 18:14。
 * 兼容早先的 20261124.3 形态（日期 + 当日第几版），统一转成日期时间显示。
 */
function parseVersion(v: string): { date: string; time: string; label: string } {
  const text = String(v || '').trim()
  const m12 = text.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/)
  if (m12) {
    const date = `${m12[1]}-${m12[2]}-${m12[3]}`
    const time = `${m12[4]}:${m12[5]}`
    return { date, time, label: `${date} ${time}` }
  }
  const m8 = text.match(/^(\d{4})(\d{2})(\d{2})(?:\.(\d+))?$/)
  if (m8) {
    const date = `${m8[1]}-${m8[2]}-${m8[3]}`
    return { date, time: '', label: date }
  }
  return { date: '', time: '', label: text }
}

function formatDateTime(iso: string): string {
  const t = iso ? new Date(iso) : null
  if (!t || Number.isNaN(t.getTime())) return ''
  return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())} ${pad2(t.getHours())}:${pad2(t.getMinutes())}`
}

const currentVersionLabel = computed(() => parseVersion(currentVersion.value).label)

const remoteNotes = computed(() => String(remote.value?.notes || remote.value?.notesMarkdown || '').trim())
const remoteVersionLabel = computed(() => (remote.value?.version ? parseVersion(remote.value.version).label : ''))
const remotePublishedLabel = computed(() => formatDateTime(String(remote.value?.publishedAt || '')))
// 手动下载兜底：优先用清单里的 exe 直链，没有就回落到仓库的最新发布页
const RELEASES_PAGE = 'https://github.com/w1949/qq-farm-bot/releases/latest'
const manualDownloadUrl = computed(() => String(remote.value?.url || '').trim() || RELEASES_PAGE)

function openManualDownload() {
  const url = manualDownloadUrl.value
  try {
    window.open(url, '_blank', 'noopener')
  } catch {
    emit('notify', `请手动打开：${url}`, 'danger')
  }
}

const progressVisible = computed(() => !!progress.value && ['download', 'verify', 'install'].includes(progress.value.stage))

const progressPercent = computed(() => {
  const p = progress.value
  if (!p) return 0
  if (p.stage !== 'download') return 100
  const num = Number(p.percent || 0)
  return Math.max(0, Math.min(100, num))
})

const progressTitle = computed(() => {
  const p = progress.value
  if (!p) return ''
  if (p.stage === 'download') return p.message || '正在下载…'
  if (p.stage === 'verify') return '校验文件完整性…'
  if (p.stage === 'install') return '已下载完成，正在替换并重启程序…'
  if (p.stage === 'error') return `更新失败：${p.message || ''}`
  return p.message || ''
})

const progressDetail = computed(() => {
  const p = progress.value
  if (!p || p.stage !== 'download') return ''
  const parts: string[] = []
  if (p.receivedText) parts.push(p.totalText ? `${p.receivedText} / ${p.totalText}` : p.receivedText)
  if (p.speedText) parts.push(p.speedText)
  if (typeof p.etaSec === 'number' && p.etaSec > 0) parts.push(`剩余约 ${p.etaSec < 60 ? `${p.etaSec} 秒` : `${Math.round(p.etaSec / 60 * 10) / 10} 分钟`}`)
  return parts.join(' · ')
})

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function startPolling() {
  if (pollTimer) return
  pollTimer = setInterval(async () => {
    try {
      const res = await api.get('/api/update/status', { skipErrorToast: true } as any)
      const data = res.data?.data
      if (!data) return
      applyState(data)
      progress.value = data.progress || null
      if (!data.downloading && data.progress?.stage !== 'verify' && data.progress?.stage !== 'install') {
        stopPolling()
        installing.value = false
      }
    } catch {
      stopPolling()
      installing.value = false
    }
  }, 1000)
}

function applyState(data: any) {
  if (!data) return
  currentVersion.value = String(data.currentVersion || '')
  canInstall.value = !!data.canInstall
  platform.value = String(data.platform || '')
  autoInstall.value = data.config?.autoInstall === true
  if (data.remote) remote.value = data.remote
  lastError.value = String(data.lastError || '')
  progress.value = data.progress || progress.value
  if (data.downloading) {
    installing.value = true
    startPolling()
  }
}

async function refresh() {
  try {
    const res = await api.get('/api/update/status', { skipErrorToast: true } as any)
    applyState(res.data?.data)
  } catch (e: any) {
    lastError.value = getApiErrorMessage(e, '读取更新状态失败')
  } finally {
    loading.value = false
  }
}

async function saveConfig() {
  saving.value = true
  try {
    const res = await api.post('/api/update/config', {
      autoInstall: autoInstall.value,
    }, { skipErrorToast: true } as any)
    applyState({ ...(res.data?.data || {}), currentVersion: currentVersion.value, canInstall: canInstall.value, platform: platform.value })
    emit('notify', '更新设置已保存', 'primary')
  } catch (e: any) {
    emit('notify', getApiErrorMessage(e, '保存失败'), 'danger')
  } finally {
    saving.value = false
  }
}

async function checkRemote() {
  checking.value = true
  lastError.value = ''
  try {
    await saveConfig()
    const res = await api.post('/api/update/check', undefined, { skipErrorToast: true } as any)
    remote.value = res.data?.data || null
    emit('notify', remote.value?.hasUpdate ? `发现新版本 ${remote.value.version}` : '当前已是最新版本', 'primary')
  } catch (e: any) {
    lastError.value = getApiErrorMessage(e, '检查更新失败')
    emit('notify', lastError.value, 'danger')
  } finally {
    checking.value = false
  }
}

async function install() {
  if (!canInstall.value) {
    emit('notify', platform.value === 'win32' ? '只有打包后的 exe 才能自动替换' : '自动替换 exe 仅支持 Windows 打包版', 'danger')
    return
  }
  installing.value = true
  try {
    const res = await api.post('/api/update/apply', undefined, { skipErrorToast: true } as any)
    const version = res.data?.data?.version || ''
    emit('notify', `开始下载 ${version}，下方显示实时进度`, 'primary')
    progress.value = res.data?.data?.progress || { stage: 'download', percent: 0, message: '准备下载…' }
    startPolling()
  } catch (e: any) {
    installing.value = false
    emit('notify', getApiErrorMessage(e, '安装更新失败'), 'danger')
  }
}

onMounted(refresh)
onBeforeUnmount(stopPolling)
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center gap-2 text-xs">
      <span class="text-sm font-semibold text-gray-900 dark:text-gray-100">当前版本 {{ currentVersionLabel || '-' }}</span>
      <span class="rounded px-1.5 py-0.5" :class="remoteBadge.color">
        发布版：{{ remoteBadge.text }}
      </span>
      <span v-if="remoteVersionLabel" class="opacity-60">（{{ remoteVersionLabel }}）</span>
    </div>

    <div class="border border-gray-200 rounded-lg bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-900/30">
      <BaseSwitch v-model="autoInstall" label="有新版时自动下载并安装（会重启程序）" />
    <p class="mt-2 text-xs opacity-70">
      更新源已内置在程序里，不需要也不能手动修改；检查更新时直接读取内置地址。
    </p>
    </div>

    <div v-if="progressVisible" class="border border-gray-200 rounded-lg p-3 dark:border-gray-700">
      <div class="mb-1 flex items-center justify-between text-xs">
        <span class="font-medium text-gray-800 dark:text-gray-100">{{ progressTitle }}</span>
        <span v-if="progress?.stage === 'download'" class="tabular-nums text-gray-600 dark:text-gray-300">{{ progressPercent.toFixed(1) }}%</span>
      </div>
      <div class="h-2 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
        <div
          class="h-full rounded-full transition-all duration-500"
          :class="progress?.stage === 'download' ? 'bg-emerald-500' : 'bg-emerald-600'"
          :style="{ width: `${progressPercent}%` }"
        />
      </div>
      <div v-if="progress?.stage === 'install'" class="mt-2 flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
        <span class="inline-block h-3 w-3 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" />
        下载已完成，脚本正在等待本进程退出后替换 exe，请不要手动关闭
      </div>
      <div v-if="progressDetail" class="mt-2 text-xs tabular-nums text-gray-600 dark:text-gray-300">{{ progressDetail }}</div>
    </div>

    <p class="text-xs opacity-70">
      自动更新失败时，可点「手动下载」跳到仓库下载新 exe，退出程序后覆盖同目录下的旧文件即可（`data/` 目录保留不动）。
    </p>

    <div class="flex flex-wrap justify-end gap-2">
      <BaseButton variant="outline" size="sm" @click="openManualDownload">
        手动下载
      </BaseButton>
      <BaseButton variant="secondary" size="sm" :loading="checking" @click="checkRemote">
        检查发布版
      </BaseButton>
      <BaseButton variant="primary" size="sm" :loading="installing" :disabled="!canInstall" @click="install">
        下载并安装
      </BaseButton>
      <BaseButton variant="ghost" size="sm" :loading="saving" @click="saveConfig">
        保存设置
      </BaseButton>
    </div>

  </div>
</template>
