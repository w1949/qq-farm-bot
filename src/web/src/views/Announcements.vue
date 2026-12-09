<script setup lang="ts">
import { parseNotes } from '@/utils/notes-markdown'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import api from '@/api'

interface AnnouncementItem { version: string; publishedAt: string; notes: string }

const items = ref<AnnouncementItem[]>([])
const loading = ref(true)
const error = ref('')
const open = ref<string>('')
const currentVersion = ref('')
let timer: any = null

/** 版本号即发布时间：202611241814 → 2026-11-24 18:14 */
function versionLabel(v: string): string {
  const m = String(v || '').trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}${m[4] ? ` ${m[4]}:${m[5] || '00'}` : ''}`
  return String(v || '')
}

function publishedLabel(v: string): string {
  const raw = String(v || '')
  if (!raw) return ''
  return raw.slice(0, 16).replace('T', ' ')
}

/** 把说明文本按行拆成标题 / 列表 / 段落，并用轻量行内样式渲染粗体与代码。 */
const blocks = computed(() => items.value.map(item => ({
  ...item,
  lines: parseNotes(item.notes),
})))

function isOpen(version: string): boolean { return open.value === version }
function toggle(version: string) {
  open.value = isOpen(version) ? '' : version
  markSeen(version)
}


function seenKey(v: string): string { return `qq-farm-bot:announce-seen:${v}` }
function markSeen(version: string) {
  try { window.localStorage.setItem(seenKey(version), '1') } catch { /* ignore */ }
}
function isNew(version: string): boolean {
  try { return window.localStorage.getItem(seenKey(version)) !== '1' } catch { return true }
}

async function load(silent = false) {
  if (!silent) loading.value = true
  try {
    const res = await api.get('/api/update/status', { skipErrorToast: true } as any)
    const data = res.data?.data || {}
    currentVersion.value = String(data.currentVersion || data.version || '')
    const list = data.announcements
    if (Array.isArray(list)) {
      items.value = list.slice(0, 10).map((x: any) => ({
        version: String(x?.version || ''),
        publishedAt: String(x?.publishedAt || ''),
        notes: String(x?.notes || x?.notesMarkdown || ''),
      })).filter((x: AnnouncementItem) => x.version && x.notes)
      if (!open.value && items.value.length) open.value = items.value[0]?.version || ""
    }
    error.value = ''
  } catch (e: any) {
    error.value = e?.message || '读取更新公告失败'
  } finally {
    loading.value = false
  }
}

function markAllSeen() {
  for (const item of items.value) markSeen(item.version)
}

onMounted(() => {
  void load()
  timer = setInterval(() => void load(true), 30000)
})
onBeforeUnmount(() => { if (timer) clearInterval(timer) })
</script>

<template>
  <div class="ann-page">
    <header class="ann-page-head">
      <div>
        <h2 class="ann-page-title">更新公告</h2>
        <p class="ann-page-sub">每个版本一条，只保留最近 10 次更新，更早的会自动覆盖</p>
      </div>
      <div class="ann-page-actions">
        <span v-if="currentVersion" class="ann-cur">当前版本 {{ versionLabel(currentVersion) }}</span>
        <button class="ann-refresh" type="button" @click="load()">刷新</button>
        <button class="ann-readall" type="button" @click="markAllSeen">全部标为已读</button>
      </div>
    </header>

    <div v-if="loading" class="ann-hint">正在读取更新公告…</div>
    <div v-else-if="error" class="ann-hint ann-hint--err">{{ error }}</div>
    <div v-else-if="!items.length" class="ann-hint">暂无更新公告</div>

    <div v-else class="ann-list">
      <article
        v-for="item in blocks"
        :key="item.version"
        class="ann-item"
        :class="{ 'ann-item--open': isOpen(item.version) }"
      >
        <button class="ann-item-head" type="button" @click="toggle(item.version)">
          <span class="ann-dot" :class="{ 'ann-dot--new': isNew(item.version) }"></span>
          <span class="ann-item-ver">{{ versionLabel(item.version) }}</span>
          <span v-if="item.version === currentVersion" class="ann-badge">当前版本</span>
          <span v-else-if="isNew(item.version)" class="ann-badge ann-badge--new">未读</span>
          <span class="ann-item-time">{{ publishedLabel(item.publishedAt) }}</span>
          <span class="ann-arrow">{{ isOpen(item.version) ? '收起' : '展开' }}</span>
        </button>
        <div v-if="isOpen(item.version)" class="ann-item-body">
          <template v-for="(line, idx) in item.lines" :key="idx">
            <div v-if="line.kind === 'blank'" class="ann-line-gap" />
            <h4 v-else-if="line.kind === 'head'" class="ann-line-head" v-html="line.html" />
            <h5 v-else-if="line.kind === 'sub'" class="ann-line-sub" v-html="line.html" />
            <p v-else-if="line.kind === 'item'" class="ann-line-item" v-html="line.html" />
            <p v-else class="ann-line-text" v-html="line.html" />
          </template>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.ann-page { padding: 20px; max-width: 880px; margin: 0 auto; }
.ann-page-head { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; justify-content: space-between; margin-bottom: 16px; }
.ann-page-title { margin: 0; font-size: 20px; font-weight: 700; color: #111827; }
:global(.dark) .ann-page-title { color: #f3f4f6; }
.ann-page-sub { margin: 4px 0 0; font-size: 12px; color: #6b7280; }
.ann-page-actions { display: flex; align-items: center; gap: 8px; }
.ann-cur { font-size: 12px; color: #6b7280; }
.ann-refresh, .ann-readall { padding: 5px 10px; border: 1px solid #e5e7eb; border-radius: 8px; background: transparent; color: #4b5563; font-size: 12px; cursor: pointer; }
.ann-refresh:hover, .ann-readall:hover { background: rgba(107, 114, 128, 0.08); }
:global(.dark) .ann-refresh, :global(.dark) .ann-readall { border-color: #374151; color: #d1d5db; }
.ann-hint { padding: 40px 0; text-align: center; font-size: 13px; color: #6b7280; }
.ann-hint--err { color: #dc2626; }
.ann-list { display: flex; flex-direction: column; gap: 10px; }
.ann-item { border: 1px solid #e5e7eb; border-radius: 12px; background: #fff; overflow: hidden; }
:global(.dark) .ann-item { border-color: #374151; background: #1f2937; }
.ann-item--open { border-color: #a7f3d0; }
.ann-item-head { display: flex; align-items: center; gap: 8px; width: 100%; padding: 12px 14px; border: 0; background: transparent; text-align: left; cursor: pointer; }
.ann-dot { width: 8px; height: 8px; border-radius: 999px; background: #d1d5db; flex: none; }
.ann-dot--new { background: #ef4444; }
.ann-item-ver { font-size: 14px; font-weight: 700; color: #111827; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
:global(.dark) .ann-item-ver { color: #f3f4f6; }
.ann-badge { padding: 1px 7px; border-radius: 999px; background: rgba(5, 150, 105, 0.12); color: #047857; font-size: 11px; font-weight: 600; }
.ann-badge--new { background: rgba(239, 68, 68, 0.12); color: #b91c1c; }
.ann-item-time { margin-left: auto; font-size: 12px; color: #6b7280; }
.ann-arrow { font-size: 12px; color: #059669; }
.ann-item-body { padding: 0 16px 14px; border-top: 1px solid #f3f4f6; }
:global(.dark) .ann-item-body { border-top-color: #374151; }
.ann-line-head { margin: 12px 0 6px; font-size: 13px; font-weight: 700; color: #059669; }
.ann-line-item { position: relative; margin: 3px 0; padding-left: 14px; font-size: 13px; line-height: 1.75; color: #374151; }
.ann-line-item::before { content: '·'; position: absolute; left: 4px; color: #059669; }
.ann-line-text { margin: 6px 0; font-size: 13px; line-height: 1.75; color: #374151; }
.ann-line-sub { margin: 10px 0 4px; font-size: 13px; font-weight: 600; color: #047857; }
.ann-line-gap { height: 6px; }
.ann-line-head strong, .ann-line-sub strong, .ann-line-item strong, .ann-line-text strong { font-weight: 700; }
.ann-code { padding: 1px 4px; border-radius: 4px; background: rgba(107, 114, 128, 0.12); font-size: 12px; }
:global(.dark) .ann-line-item, :global(.dark) .ann-line-text { color: #d1d5db; }
</style>
