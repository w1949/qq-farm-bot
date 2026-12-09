<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import GameSpaceSwitch from '@/components/GameSpaceSwitch.vue'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'
import { allMenuRoutes } from '@/router/menu'
import { useAppStore } from '@/stores/app'

const route = useRoute()
const appStore = useAppStore()
const isDesktop = useMediaQuery('(min-width: 1024px)')
const { sidebarOpen, sidebarCollapsed } = storeToRefs(appStore)
const currentPage = computed(() => allMenuRoutes.find(item => item.name === route.name))
const navigationExpanded = computed(() => isDesktop.value ? !sidebarCollapsed.value : sidebarOpen.value)
const navigationToggleLabel = computed(() => navigationExpanded.value ? '收起侧栏' : '展开侧栏')
const navigationIcon = computed(() => {
  if (!isDesktop.value)
    return 'i-carbon-menu'
  return navigationExpanded.value ? 'i-carbon-side-panel-close' : 'i-carbon-side-panel-open'
})

function toggleNavigation() {
  if (isDesktop.value)
    appStore.toggleSidebarCollapsed()
  else
    appStore.toggleSidebar()
}
</script>

<template>
  <header class="page-header">
    <div class="page-heading min-w-0">
      <span v-if="currentPage" class="page-heading__icon" :class="currentPage.icon" />
      <h1 class="page-heading__title" tabindex="-1">
        {{ currentPage?.label || 'QQ农场智能助手' }}
      </h1>
    </div>
    <div class="flex shrink-0 items-center gap-1">
      <NButton quaternary circle aria-controls="app-sidebar" :aria-expanded="navigationExpanded" :aria-label="navigationToggleLabel" :title="navigationToggleLabel" @click="toggleNavigation">
        <div class="text-xl" :class="navigationIcon" />
      </NButton>
      <ThemeSwitcher />
      <GameSpaceSwitch />
    </div>
  </header>
</template>

<style scoped>
.page-header {
  position: relative;
  min-height: 48px;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0;
  padding: 2px 2px 2px 0;
}

.page-header::after {
  position: absolute;
  right: 0;
  bottom: -8px;
  left: 0;
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--tech-halo), transparent);
  opacity: 0.6;
  content: '';
}

.page-heading {
  display: flex;
  align-items: center;
  gap: 12px;
}

.page-heading__icon {
  width: 36px;
  height: 36px;
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  color: var(--ui-primary);
  font-size: 20px;
  background: linear-gradient(150deg, color-mix(in srgb, var(--ui-primary) 16%, transparent), color-mix(in srgb, var(--ui-teal) 8%, transparent));
  box-shadow:
    inset 0 0 0 1px color-mix(in srgb, var(--ui-primary) 20%, transparent),
    0 8px 20px -12px var(--tech-halo);
}

.page-heading__title {
  overflow: hidden;
  margin: 0;
  color: var(--ui-ink);
  font-size: 22px;
  font-weight: var(--fw-700);
  line-height: 1.3;
  letter-spacing: 0.01em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 1023px) {
  .page-heading__title {
    font-size: 19px;
  }
}
</style>
