/** 极轻量的更新说明渲染：只处理标题 / 列表 / 粗体 / 行内代码，避免引入整包 Markdown 解析器。 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 行内样式：`code` 与 **bold**，输入自动转义，输出可安全交给 v-html。 */
export function renderInline(text: string): string {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code class="ann-code">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
}

export interface NotesLine {
  kind: 'head' | 'sub' | 'item' | 'blank' | 'text'
  html: string
}

export function parseNotes(notes: string): NotesLine[] {
  return String(notes || '')
    .split('\n')
    .map(line => line.trimEnd())
    .map((line) => {
      if (!line.trim()) return { kind: 'blank' as const, html: '' }
      const head = line.match(/^#{1,2}\s+(.*)$/)
      if (head) return { kind: 'head' as const, html: renderInline(head[1] || '') }
      const sub = line.match(/^#{3,6}\s+(.*)$/)
      if (sub) return { kind: 'sub' as const, html: renderInline(sub[1] || '') }
      const item = line.match(/^\s*[-*·]\s+(.*)$/)
      if (item) return { kind: 'item' as const, html: renderInline(item[1] || '') }
      return { kind: 'text' as const, html: renderInline(line) }
    })
}

/** 跳过说明开头的 `## 版本号 更新说明` 标题，避免和卡片标题重复。 */
export function stripNotesHeading(notes: string): string {
  return String(notes || '').replace(/^\s*#{1,2}\s*[^\n]*更新说明[^\n]*\n+/, '').trim()
}
