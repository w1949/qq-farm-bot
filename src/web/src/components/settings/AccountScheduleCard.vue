<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

interface RunScheduleState {
  enabled: boolean
  start: string
  stop: string
  inWindow?: boolean
  minutesUntilNextSwitch?: number
  summary?: string
  runningAccountIds?: string[]
}

const emit = defineEmits<{ notify: [message: string, type?: 'primary' | 'danger'] }>()

const DEFAULT_STATE: RunScheduleState = { enabled: false, start: '08:00', stop: '23:00' }

const state = ref<RunScheduleState>({ ...DEFAULT_STATE })
const loading = ref(true)
const saving = ref(false)
const applying = ref(false)
const testing = ref(false)
const lastTest = ref('')

const disabled = computed(() => loading.value || saving.value || applying.value)
const enabled = computed(() => state.value.enabled)

const status = computed(() => {
  if (loading.value) return '加载中'
  if (!state.value.enabled) return '已关闭'
  return state.value.inWindow ? '运行时段内' : '休眠中'
})

const detail = computed(() => {
  if (!state.value.enabled) return '未启用定时启停，账号会一直运行'
  const next = Number(state.value.minutesUntilNextSwitch || -1)
  const nextText = next >= 0
    ? `约 ${Math.floor(next / 60) > 0 ? `${Math.floor(next / 60)} 小时 ` : ''}${next % 60} 分钟后${state.value.inWindow ? '停止' : '启动'}`
    : ''
  return `每天 ${state.value.start} 启动，${state.value.stop} 停止${nextText ? `；${nextText}` : ''}`
})

const runningLabel = computed(() => {
  if (!state.value.enabled) return ''
  return state.value.inWindow ? '当前在运行时段内，账号应保持运行' : '当前不在运行时段，账号会被自动停止'
})

function normalize(input: any): RunScheduleState {
  const src = input && typeof input === 'object' ? input : {}
  return {
    enabled: src.enabled === true,
    start: typeof src.start === 'string' ? src.start : DEFAULT_STATE.start,
    stop: typeof src.stop === 'string' ? src.stop : DEFAULT_STATE.stop,
    inWindow: src.inWindow,
    minutesUntilNextSwitch: src.minutesUntilNextSwitch,
    summary: src.summary,
    runningAccountIds: Array.isArray(src.runningAccountIds) ? src.runningAccountIds : [],
  }
}

async function load() {
  loading.value = true
  try {
    const res = await api.get('/api/run-schedule', { skipErrorToast: true } as any)
    if (res.data?.ok)
      state.value = { ...state.value, ...normalize(res.data.data) }
  }
  catch (e) {
    console.error('加载定时启停配置失败', e)
  }
  finally {
    loading.value = false
  }
}

async function save(patch: Partial<RunScheduleState>, message = '定时启停已保存') {
  if (disabled.value)
    return false
  saving.value = true
  try {
    const payload = {
      enabled: patch.enabled ?? state.value.enabled,
      start: patch.start ?? state.value.start,
      stop: patch.stop ?? state.value.stop,
    }
    const res = await api.post('/api/run-schedule', payload)
    if (!res.data?.ok) {
      emit('notify', getApiErrorMessage(res.data, '保存失败'), 'danger')
      return false
    }
    state.value = { ...state.value, ...normalize({ ...payload, ...res.data.data }) }
    emit('notify', message, 'primary')
    return true
  }
  catch (e: any) {
    emit('notify', `保存失败: ${getApiErrorMessage(e, '未知错误')}`, 'danger')
    return false
  }
  finally {
    saving.value = false
  }
}

function toggle(next: boolean | undefined) {
  const value = next === true
  void save({ enabled: value }, value ? '已开启定时启停' : '已关闭定时启停')
}

function onTimeChange(key: 'start' | 'stop', value: string) {
  const text = String(value || '').slice(0, 5)
  if (!/^\d{2}:\d{2}$/.test(text) || text === state.value[key])
    return
  void save({ [key]: text } as any, '运行时段已更新')
}

async function testCodeRefresh() {
  if (disabled.value || testing.value)
    return
  testing.value = true
  lastTest.value = ''
  try {
    const res = await api.post('/api/qq-code/refresh', undefined, { skipErrorToast: true } as any)
    if (!res.data?.ok) {
      lastTest.value = `取 Code 失败：${getApiErrorMessage(res.data, '未知错误')}`
      emit('notify', lastTest.value, 'danger')
      return
    }
    lastTest.value = `已取得新 Code（${String(res.data.data?.code || '').slice(0, 8)}…），已写回账号`
    emit('notify', 'NapCat 自动补 Code 成功，已写回账号', 'primary')
  }
  catch (e: any) {
    lastTest.value = `取 Code 失败：${getApiErrorMessage(e, '未知错误')}`
    emit('notify', lastTest.value, 'danger')
  }
  finally {
    testing.value = false
  }
}

async function applyAll() {
  if (disabled.value)
    return
  applying.value = true
  try {
    const res = await api.post('/api/run-schedule/apply-all')
    if (!res.data?.ok) {
      emit('notify', getApiErrorMessage(res.data, '应用失败'), 'danger')
      return
    }
    emit('notify', `已把当前运行时段应用到全部 ${res.data.data?.applied || 0} 个账号`, 'primary')
    void load()
  }
  catch (e: any) {
    emit('notify', `应用失败: ${getApiErrorMessage(e, '未知错误')}`, 'danger')
  }
  finally {
    applying.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="space-y-3">
    <div class="flex items-center justify-between gap-3">
      <div>
        <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
          定时启停
        </h4>
        <p class="mt-0.5 text-xs text-gray-500">
          给当前账号设置每日运行时段，到点自动启动、到点自动停止，避免夜间挂机
        </p>
      </div>
    </div>
    <div class="border border-gray-200 rounded-lg bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800 sm:p-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0 flex items-center gap-3">
          <BaseSwitch :model-value="enabled" :disabled="disabled" @update:model-value="toggle" />
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm font-semibold text-gray-900 dark:text-gray-100">每日运行时段</span>
              <span
                class="rounded px-1.5 py-0.5 text-[11px] leading-tight font-medium"
                :class="!enabled ? 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400' : state.inWindow ? 'bg-green-100 text-green-600 dark:bg-green-900/30 dark:text-green-400' : 'bg-amber-100 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400'"
              >
                {{ status }}
              </span>
            </div>
            <p class="mt-1 break-words text-xs text-gray-500">
              {{ detail }}
            </p>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <label class="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
            启动
            <input
              type="time"
              class="schedule-time"
              :value="state.start"
              :disabled="disabled"
              @change="onTimeChange('start', ($event.target as HTMLInputElement).value)"
            >
          </label>
          <label class="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
            停止
            <input
              type="time"
              class="schedule-time"
              :value="state.stop"
              :disabled="disabled"
              @change="onTimeChange('stop', ($event.target as HTMLInputElement).value)"
            >
          </label>
          <BaseButton variant="outline" size="sm" :loading="applying" :disabled="disabled" @click="applyAll">
            应用到全部账号
          </BaseButton>
          <BaseButton variant="ghost" size="sm" :loading="testing" :disabled="disabled" @click="testCodeRefresh">
            测试自动补 Code
          </BaseButton>
        </div>
      </div>
      <p v-if="enabled" class="mt-2 text-xs" :class="state.inWindow ? 'text-green-600' : 'text-amber-600'">
        {{ runningLabel }}
      </p>
      <p class="mt-2 text-xs text-gray-500">
        停止时等于把账号下线。QQ 的 Code 一次性有效：若已在「设置 → 登录设置」配好 NapCat 插件（免扫码取 Code 路径），到点启动前会自动补新 Code；没配则需重新抓包。
      </p>
      <p v-if="lastTest" class="mt-1 break-all text-xs" :class="lastTest.includes('失败') ? 'text-red-500' : 'text-green-600'">
        {{ lastTest }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.schedule-time {
  border: 1px solid var(--theme-border, #d1d5db);
  border-radius: 6px;
  background: transparent;
  padding: 2px 4px;
  font-size: 12px;
  color: inherit;
}
.schedule-time:disabled {
  opacity: 0.6;
}
</style>
