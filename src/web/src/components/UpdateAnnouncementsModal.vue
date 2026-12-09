<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import api from '@/api'
import { parseNotes, stripNotesHeading } from '@/utils/notes-markdown'

interface AnnouncementItem { version: string; publishedAt: string; notes: string }

const items = ref<AnnouncementItem[]>([])
const visible = ref(false)
const active = ref(0)
let timer: any = null
let stopped = false

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/** 版本号即发布时间：202611241814 → 2026-11-24 18:14 */
function versionLabel(v: string): string {
  const m = String(v || '').trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}${m[4] ? ` ${m[4]}:${m[5] || '00'}` : ''}`
  return String(v || '')
}

const current = computed(() => items.value[active.value] || null)
const currentLabel = computed(() => (current.value ? versionLabel(current.value.version) : ''))
const currentNotes = computed(() => String(current.value?.notes || '').trim())
// 与公告页同一套轻量渲染：标题、子标题、列表项、行内加粗与代码
const currentBlocks = computed(() => parseNotes(stripNotesHeading(currentNotes.value)))

function seenKey(v: string): string { return `qq-farm-bot:announce-seen:${v}` }

function alreadySeen(list: AnnouncementItem[]): boolean {
  const latest = list[0]
  if (!latest) return true
  try { return window.localStorage.getItem(seenKey(latest.version)) === '1' } catch { return false }
}

async function load(): Promise<boolean> {
  try {
    const res = await api.get('/api/update/status', { skipErrorToast: true } as any)
    const list = res.data?.data?.announcements
    if (!Array.isArray(list) || !list.length) return false
    items.value = list.slice(0, 10).map((x: any) => ({
      version: String(x?.version || ''),
      publishedAt: String(x?.publishedAt || ''),
      notes: String(x?.notes || x?.notesMarkdown || ''),
    })).filter((x: AnnouncementItem) => x.version && x.notes)
    if (!items.value.length) return false
    if (alreadySeen(items.value)) { stopped = true; return true }
    active.value = 0
    visible.value = true
    stopped = true
    return true
  } catch {
    return false
  }
}

function close() {
  visible.value = false
  const latest = items.value[0]
  if (latest) {
    try { window.localStorage.setItem(seenKey(latest.version), '1') } catch { /* ignore */ }
  }
}

function select(index: number) { active.value = index }

function onKey(e: KeyboardEvent) { if (e.key === 'Escape' && visible.value) close() }

onMounted(() => {
  window.addEventListener('keydown', onKey)
  void load()
  timer = setInterval(() => { if (!stopped) void load() }, 15000)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  if (timer) clearInterval(timer)
})
</script>

<template>
  <Teleport to="body">
    <div v-if="visible" class="ann-mask" role="dialog" aria-modal="true" @click.self="close">
      <div class="ann-card">
        <div class="ann-head">
          <span class="ann-icon">📢</span>
          <div class="min-w-0">
            <h3 class="ann-title">更新公告</h3>
            <p class="ann-sub">最近 {{ items.length }} 次版本更新内容</p>
          </div>
          <button class="ann-x" type="button" aria-label="关闭" @click="close">×</button>
        </div>

        <div class="ann-tabs">
          <button
            v-for="(item, idx) in items"
            :key="item.version"
            type="button"
            class="ann-tab"
            :class="{ 'ann-tab--on': idx === active }"
            @click="select(idx)"
          >
            {{ versionLabel(item.version) }}
          </button>
        </div>

        <div class="ann-body">
          <div class="ann-body-head">
            <span class="ann-tag">{{ currentLabel }}</span>
            <span v-if="current?.publishedAt" class="ann-time">发布时间 {{ current.publishedAt.slice(0, 16).replace('T', ' ') }}</span>
          </div>
          <div class="ann-pre ann-rich">
            <template v-for="(line, i) in currentBlocks" :key="i">
              <div v-if="line.kind === 'blank'" class="ann-gap" />
              <h4 v-else-if="line.kind === 'head'" class="ann-h" v-html="line.html" />
              <h5 v-else-if="line.kind === 'sub'" class="ann-sh" v-html="line.html" />
              <p v-else-if="line.kind === 'item'" class="ann-li" v-html="line.html" />
              <p v-else class="ann-p" v-html="line.html" />
            </template>
          </div>
        </div>

        <div class="ann-foot">
          <span class="ann-count">第 {{ active + 1 }} / {{ items.length }} 条</span>
          <div class="ann-actions">
            <button class="ann-btn" type="button" :disabled="active >= items.length - 1" @click="select(Math.min(items.length - 1, active + 1))">更早</button>
            <button class="ann-btn" type="button" :disabled="active <= 0" @click="select(Math.max(0, active - 1))">更新</button>
            <button class="ann-btn ann-btn--primary" type="button" @click="close">知道了</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ann-mask { position: fixed; inset: 0; z-index: 2000; display: flex; align-items: center; justify-content: center; padding: 20px; background: rgba(15, 23, 42, 0.55); }
.ann-card { display: flex; width: 100%; max-width: 620px; max-height: min(80vh, 680px); flex-direction: column; overflow: hidden; border-radius: 14px; background: #fff; box-shadow: 0 24px 60px rgba(15, 23, 42, 0.28); }
:global(.dark) .ann-card { background: #1f2937; }
.ann-head { display: flex; gap: 10px; padding: 16px 16px 0; }
.ann-icon { font-size: 20px; }
.ann-title { margin: 0; font-size: 16px; font-weight: 700; color: #111827; }
:global(.dark) .ann-title { color: #f3f4f6; }
.ann-sub { margin: 3px 0 0; font-size: 12px; color: #6b7280; }
.ann-x { margin-left: auto; width: 28px; height: 28px; border: 0; border-radius: 8px; background: transparent; color: #6b7280; font-size: 18px; cursor: pointer; }
.ann-x:hover { background: rgba(107, 114, 128, 0.12); }
.ann-tabs { display: flex; flex-wrap: wrap; gap: 6px; padding: 12px 16px 0; }
.ann-tab { padding: 3px 9px; border: 1px solid #e5e7eb; border-radius: 999px; background: transparent; color: #4b5563; font-size: 12px; cursor: pointer; }
.ann-tab--on { border-color: #059669; background: rgba(5, 150, 105, 0.1); color: #047857; font-weight: 600; }
:global(.dark) .ann-tab { border-color: #374151; color: #d1d5db; }
.ann-body { margin: 12px 16px 0; padding: 12px; border: 1px solid #e5e7eb; border-radius: 10px; background: #f9fafb; overflow: auto; }
:global(.dark) .ann-body { border-color: #374151; background: rgba(17, 24, 39, 0.5); }
.ann-body-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; }
.ann-tag { padding: 2px 8px; border-radius: 999px; background: rgba(16, 185, 129, 0.12); color: #059669; font-size: 12px; font-weight: 600; }
.ann-time { font-size: 12px; color: #6b7280; }
.ann-pre { margin: 0; word-break: break-word; font-size: 13px; line-height: 1.7; color: #374151; }
.ann-h { margin: 2px 0 8px; font-size: 14px; font-weight: 700; color: #111827; }
:global(.dark) .ann-h { color: #f3f4f6; }
.ann-sh { margin: 12px 0 4px; font-size: 13px; font-weight: 700; color: #047857; }
.ann-li { margin: 0 0 6px; padding-left: 14px; position: relative; }
.ann-li::before { position: absolute; left: 2px; top: 0.72em; width: 5px; height: 5px; border-radius: 50%; background: #10b981; content: ''; }
.ann-p { margin: 0 0 6px; }
.ann-gap { height: 6px; }
:global(.ann-rich strong) { font-weight: 700; }
:global(.ann-rich code) { padding: 1px 5px; border-radius: 5px; background: #ecfdf5; color: #047857; font-size: 12px; }
:global(.dark) .ann-pre { color: #d1d5db; }
.ann-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 14px 16px 16px; }
.ann-count { font-size: 12px; color: #6b7280; }
.ann-actions { display: flex; gap: 8px; }
.ann-btn { padding: 6px 12px; border: 1px solid #e5e7eb; border-radius: 8px; background: transparent; color: #4b5563; font-size: 13px; cursor: pointer; }
.ann-btn:disabled { opacity: 0.45; cursor: default; }
.ann-btn--primary { border-color: #059669; background: #059669; color: #fff; font-weight: 600; }
</style>
