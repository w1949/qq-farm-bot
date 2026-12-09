<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { NTab, NTabs } from 'naive-ui/es/tabs'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import { runWxLoginStatusPoll } from '@/utils/wx-login-poll'

const props = defineProps<{
  show: boolean
  editData?: any
}>()

const emit = defineEmits(['close', 'saved'])

const loading = ref(false)
const errorMessage = ref('')
const activeLoginTab = ref<'code' | 'wx_qr' | 'qq_qr'>('code')
const loginSettingsLoaded = ref(false)
const loginSettings = ref({
  wechatQrLogin: true,
  qqQrLogin: false,
  napCatEndpoint: '',
  napCatSignature: '',
})
let loginSettingsRequestVersion = 0
const wxTaskId = ref('')
const wxStatus = ref('')
const wxError = ref('')
const wxLoading = ref(false)
const wxQrUrl = ref('')
let wxPollTimer: ReturnType<typeof setTimeout> | undefined
let wxQrObjectUrl = ''
let wxFlowVersion = 0
let wxPollController: AbortController | undefined
let wxPollInFlight: Promise<void> | undefined
let wxPollKey = ''
let wxPendingCode = ''
// 编辑态扫码时，后端 /api/wx-login/tasks/:id/code 已经把 Code 和凭据写回账号；
// 后续保存账号接口必须知道这一点，否则会把同一个 Code 误判成「已经用过」。
let wxPendingCodeSaved = false
// 扫码确认后后端会返回续期凭据（refreshtoken 等），随账号一起保存才能免扫码续期。
let wxPendingCredential: Record<string, any> | null = null
const qqTaskId = ref('')
const qqStatus = ref('')
const qqError = ref('')
const qqLoading = ref(false)
const qqQrUrl = ref('')
let qqPollTimer: ReturnType<typeof setTimeout> | undefined
let qqFlowVersion = 0
let qqPollController: AbortController | undefined
let qqPollInFlight: Promise<void> | undefined
let qqPollKey = ''
let qqPendingCode = ''
let qrNameSubmitTimer: ReturnType<typeof setTimeout> | undefined

const wechatQrLoginEnabled = computed(() => loginSettingsLoaded.value && loginSettings.value.wechatQrLogin)
const qqQrLoginEnabled = computed(() => loginSettingsLoaded.value && loginSettings.value.qqQrLogin)

// 表单数据
const form = reactive({
  name: '',
  code: '',
  platform: 'qq' as 'qq' | 'wx',
})

// 添加账号
async function addAccount(data: any, isRelogin = false) {
  const name = String(data?.name || '').trim()
  if (!isRelogin && !name) {
    errorMessage.value = '请输入账号备注'
    return false
  }

  loading.value = true
  errorMessage.value = ''
  try {
    const res = await api.post('/api/accounts', { ...data, name })
    if (res.data.ok) {
      emit('saved')
      close()
      return true
    }
    else {
      errorMessage.value = `保存失败: ${getApiErrorMessage(res.data, '请求失败')}`
    }
  }
  catch (e: any) {
    errorMessage.value = `保存失败: ${getApiErrorMessage(e, '请求失败')}`
  }
  finally {
    loading.value = false
  }

  return false
}

function clearQrNameSubmitTimer() {
  if (qrNameSubmitTimer) {
    clearTimeout(qrNameSubmitTimer)
    qrNameSubmitTimer = undefined
  }
}

async function addQrAccount(platform: 'wx' | 'qq', code: string, nickname: string, credential: Record<string, any> | null = null, codeSaved = false) {
  const name = form.name.trim() || nickname
  if (platform === 'wx') {
    wxPendingCode = code
    wxPendingCodeSaved = codeSaved
    // 部分环境不回传 refreshtoken，但 loginBuffer 仍是长效凭证，
    // 不能因为缺刷新令牌就把整套续期凭据丢掉。
    if (credential && (credential.refreshtoken || credential.loginBuffer || credential.expires_at))
      wxPendingCredential = credential
  }
  else {
    qqPendingCode = code
  }

  if (!name) {
    if (platform === 'wx') {
      wxStatus.value = '登录授权已完成，等待填写账号备注'
      wxError.value = '未获取到微信昵称，请填写账号备注'
    }
    else {
      qqStatus.value = '登录授权已完成，等待填写账号备注'
      qqError.value = '未获取到 QQ 昵称，请填写账号备注'
    }
    return
  }

  form.name = name
  await submitPendingQrAccount(platform)
}

async function submitPendingQrAccount(platform: 'wx' | 'qq') {
  const name = form.name.trim() || props.editData?.name || ''
  const code = platform === 'wx' ? wxPendingCode : qqPendingCode
  const codeSaved = platform === 'wx' && wxPendingCodeSaved
  if (!name || !code || !props.show || activeLoginTab.value !== `${platform}_qr`)
    return

  if (platform === 'wx') {
    wxPendingCode = ''
    wxPendingCodeSaved = false
    wxError.value = ''
    wxStatus.value = props.editData ? '正在重新登录...' : '正在添加账号...'
  }
  else {
    qqPendingCode = ''
    qqError.value = ''
    qqStatus.value = props.editData ? '正在重新登录...' : '正在添加账号...'
  }

  const credential = platform === 'wx' ? wxPendingCredential : null
  const payload: any = {
    // 编辑态重扫时直接更新原账号，不再靠备注名碰巧匹配（不匹配会新增重复账号）。
    ...(props.editData?.id ? { id: String(props.editData.id) } : {}),
    name,
    code,
    platform,
    loginType: 'manual',
    // 重新登录即代表上一次的续期失败已恢复：显式清空失败标记，
    // 否则账号管理页会一直显示「待续期」的琥珀色。
    wxCredentialRefreshError: '',
    wxCredentialLastAttemptAt: Date.now(),
    ...(codeSaved ? { wxQrCodeSaved: true } : {}),
    ...(credential
      ? {
          wxid: credential.wxid,
          refreshtoken: credential.refreshtoken,
          accesstoken: credential.accesstoken,
          loginBuffer: credential.loginBuffer,
          expires_in: credential.expires_in,
          expires_at: credential.expires_at,
          wxCredentialRefreshedAt: Number(credential.wxCredentialRefreshedAt) || Date.now(),
        }
      : {}),
  }
  const saved = await addAccount(payload, !!props.editData)
  if (saved) {
    wxPendingCredential = null
    wxPendingCodeSaved = false
  }
  else if (props.show && activeLoginTab.value === `${platform}_qr`) {
    if (platform === 'wx') {
      wxPendingCode = code
      wxPendingCodeSaved = codeSaved
    }
    else {
      qqPendingCode = code
    }
  }
}

async function loadLoginSettings() {
  const requestVersion = ++loginSettingsRequestVersion
  loginSettingsLoaded.value = false
  try {
    const response = await api.get('/api/settings/login-config', { skipErrorToast: true } as any)
    if (requestVersion !== loginSettingsRequestVersion)
      return
    const data = response.data?.data
    loginSettings.value = {
      wechatQrLogin: typeof data?.wechatQrLogin === 'boolean' ? data.wechatQrLogin : true,
      qqQrLogin: typeof data?.qqQrLogin === 'boolean' ? data.qqQrLogin : false,
      napCatEndpoint: typeof data?.napCatEndpoint === 'string' ? data.napCatEndpoint : '',
      napCatSignature: typeof data?.napCatSignature === 'string' ? data.napCatSignature : '',
    }
  }
  catch {
    if (requestVersion !== loginSettingsRequestVersion)
      return
    // Keep the existing login entries available when an older server has no endpoint yet.
    loginSettings.value = {
      wechatQrLogin: true,
      qqQrLogin: false,
      napCatEndpoint: '',
      napCatSignature: '',
    }
  }
  finally {
    if (requestVersion === loginSettingsRequestVersion) {
      loginSettingsLoaded.value = true
      if (activeLoginTab.value === 'wx_qr' && !loginSettings.value.wechatQrLogin)
        activeLoginTab.value = 'code'
      if (activeLoginTab.value === 'qq_qr' && !loginSettings.value.qqQrLogin)
        activeLoginTab.value = 'code'
      if (activeLoginTab.value === 'qq_qr' && loginSettings.value.qqQrLogin && !qqTaskId.value)
        void startQqLogin()
    }
  }
}

// 手动提交
async function submitManual() {
  errorMessage.value = ''
  if (!props.editData && !form.name.trim()) {
    errorMessage.value = '请输入账号备注'
    return
  }
  if (!form.code) {
    errorMessage.value = '请输入Code'
    return
  }
  form.name = form.name.trim()

  let code = form.code.trim()
  const match = code.match(/[?&]code=([^&]+)/i)
  if (match && match[1]) {
    code = decodeURIComponent(match[1])
    form.code = code
  }

  const payload: any = {
    name: form.name,
    code,
    platform: props.editData ? (props.editData.platform || 'qq') : form.platform,
    loginType: 'manual',
  }
  // 微信账号把抓到的 openID 一起带上，握手时网关需要它。
  const targetPlatform = String(payload.platform || 'qq').toLowerCase()
  if (['wx', 'wechat', 'weixin'].includes(targetPlatform)) {
    const capturedOpenId = String(captureInfo.value.wxOpenId || '').trim()
    if (capturedOpenId) payload.openId = capturedOpenId
  }

  await addAccount(payload, !!props.editData)
}

// ---------------- 本机自动抓取 Code（内置抓包，不操作 QQ 界面） ----------------
const captureActive = ref(false)
const captureLoading = ref(false)
const captureMessage = ref('')
const captureError = ref('')
const captureInfo = ref<any>({
  platform: '',
  windows: false,
  qq: { running: false },
  wechat: { running: false, path: '', exe: '' },
  ca: { installed: false, scope: '', file: '' },
  proxy: { running: false, port: 0, systemProxyOn: false, error: '' },
  code: '',
  wxCode: '',
})
let capturePollTimer: ReturnType<typeof setTimeout> | undefined

function switchCapturePlatform(platform: 'qq' | 'wx') {
  if (props.editData) return
  const otherCode = platform === 'wx' ? captureInfo.value.code : captureInfo.value.wxCode
  if (form.code && form.code === String(otherCode || '')) form.code = ''
  form.platform = platform
}

function captureTimeLabel(platform: 'qq' | 'wx'): string {
  const raw = String(platform === 'wx' ? captureInfo.value.wxCapturedAt || '' : captureInfo.value.capturedAt || '')
  if (!raw) return ''
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n))
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

const caTrusted = computed(() => !!captureInfo.value.ca?.installed)
const captureVisibleError = computed(() => captureError.value || captureInfo.value.proxy?.error || '')

function stopCapturePolling() {
  if (capturePollTimer) {
    clearTimeout(capturePollTimer)
    capturePollTimer = undefined
  }
}

async function refreshCaptureStatus() {
  try {
    const res = await api.get('/api/capture/status', { skipErrorToast: true } as any)
    const data = res.data?.data || {}
    captureInfo.value = {
      ...captureInfo.value,
      ...data,
      qq: data.qq || { running: false },
      ca: data.ca || { installed: false, scope: '', file: '' },
      proxy: data.proxy || { running: false, port: 0, systemProxyOn: false, error: '' },
    }
    if (res.data?.ok === false)
      return false
    const wantWx = form.platform === 'wx'
    const code = String((wantWx ? (data.wxCode || '') : (data.code || '')) || '').trim()
    if (code && code !== form.code) {
      form.code = code
      captureActive.value = false
      stopCapturePolling()
      let applied = false
      if (props.editData?.id) {
        try {
          await api.post('/api/capture/apply-code', {
            accountId: String(props.editData.id),
            code,
            platform: wantWx ? 'wx' : 'qq',
          }, { skipErrorToast: true } as any)
          applied = true
          emit('saved')
        }
        catch {
          applied = false
        }
      }
      await api.post('/api/capture/stop', undefined, { skipErrorToast: true } as any).catch(() => undefined)
      captureMessage.value = applied
        ? '新 Code 已写入账号，关闭窗口后点「启动」即可'
        : '已自动抓取到 Code，确认无误后点「保存/添加」'
      return true
    }
    return false
  }
  catch {
    return false
  }
}

async function pollCapture() {
  if (!captureActive.value)
    return
  const done = await refreshCaptureStatus()
  if (done || !captureActive.value)
    return
  capturePollTimer = setTimeout(() => void pollCapture(), 1500)
}

async function startCapture() {
  captureLoading.value = true
  captureError.value = ''
  captureMessage.value = ''
  try {
    const res = await api.post('/api/capture/start')
    if (res.data?.ok === false)
      throw new Error(String(res.data?.error || '抓包启动失败'))
    const data = res.data?.data || {}
    captureInfo.value = {
      ...captureInfo.value,
      windows: !!data.windows,
      qq: data.qq || captureInfo.value.qq,
      ca: data.ca || { installed: !!data.caInstalled, scope: '' },
      proxy: { ...captureInfo.value.proxy, running: true, port: Number(data.port) || 0, systemProxyOn: !!data.systemProxyOn, error: '' },
    }
    if (data.error)
      captureError.value = String(data.error)
    captureMessage.value = String(data.hint || '抓包已启动，请在 QQ 中打开「经典农场」小程序')
    captureActive.value = true
    void pollCapture()
  }
  catch (e: any) {
    captureError.value = getApiErrorMessage(e, '抓包启动失败')
  }
  finally {
    captureLoading.value = false
  }
}

async function installCert() {
  captureLoading.value = true
  captureError.value = ''
  try {
    const res = await api.post('/api/capture/ca', undefined, { skipErrorToast: true } as any)
    const result = res.data?.data || {}
    if (res.data?.ok) {
      captureInfo.value.ca = result
      if (captureActive.value) {
        const en = await api.post('/api/capture/proxy/enable', undefined, { skipErrorToast: true } as any).catch(() => null)
        captureInfo.value.proxy.systemProxyOn = !!en?.data?.data?.systemProxyOn
      }
      captureMessage.value = `${result.detail || '根证书已信任'}；如小程序已打开，请完全退出 QQ 后重新登录再打开小程序`
      if (!captureActive.value)
        void refreshCaptureStatus()
    }
    else {
      captureError.value = String(res.data?.error || '证书安装失败')
    }
  }
  catch (e: any) {
    captureError.value = getApiErrorMessage(e, '证书安装失败')
  }
  finally {
    captureLoading.value = false
  }
}

async function stopCapture() {
  captureActive.value = false
  stopCapturePolling()
  captureMessage.value = '已停止抓包，系统代理已恢复'
  try {
    await api.post('/api/capture/stop', undefined, { skipErrorToast: true } as any)
  }
  catch {}
}

function resetCapture() {
  captureActive.value = false
  stopCapturePolling()
  captureMessage.value = ''
  captureError.value = ''
}

function stopWxPolling() {
  if (wxPollTimer) {
    clearTimeout(wxPollTimer)
    wxPollTimer = undefined
  }
  wxPollController?.abort()
  wxPollController = undefined
}

function resetWxLogin() {
  const oldTaskId = wxTaskId.value
  wxFlowVersion += 1
  stopWxPolling()
  if (oldTaskId) {
    void api.delete(`/api/wx-login/tasks/${oldTaskId}`, { skipErrorToast: true } as any).catch(() => undefined)
  }
  if (wxQrObjectUrl) {
    URL.revokeObjectURL(wxQrObjectUrl)
    wxQrObjectUrl = ''
  }
  wxTaskId.value = ''
  wxStatus.value = ''
  wxError.value = ''
  wxQrUrl.value = ''
  wxLoading.value = false
  wxPendingCredential = null
  wxPendingCode = ''
  wxPendingCodeSaved = false
  clearQrNameSubmitTimer()
}

function isWxFlowActive(taskId: string, flowVersion: number) {
  return flowVersion === wxFlowVersion && taskId === wxTaskId.value
}

async function getWxCodeAndAdd(taskId: string, flowVersion: number) {
  if (!isWxFlowActive(taskId, flowVersion))
    return
  // 编辑态重扫把账号 id 一并交给后端，让新凭据直接写回原账号；
  // 即便前端后续保存失败，也不会留下旧 token / 旧错误标记。
  const editAccountId = props.editData?.id ? String(props.editData.id) : ''
  const codeResult = await api.post(`/api/wx-login/tasks/${taskId}/code`, editAccountId ? { account_id: editAccountId } : undefined)
  if (!isWxFlowActive(taskId, flowVersion))
    return
  const code = String(codeResult.data?.data?.code || '').trim()
  const nickname = String(codeResult.data?.data?.nickname || '').trim()
  const credential = codeResult.data?.data?.credential || null
  const codeSaved = codeResult.data?.data?.code_saved === true
  if (!code)
    throw new Error('未获取到登录 Code')

  await addQrAccount('wx', code, nickname, credential, codeSaved)
}

async function confirmWxLogin(taskId: string, flowVersion: number) {
  if (!isWxFlowActive(taskId, flowVersion))
    return
  wxStatus.value = '正在建立登录会话...'
  await api.post(`/api/wx-login/tasks/${taskId}/confirm`)
  if (!isWxFlowActive(taskId, flowVersion))
    return
  await getWxCodeAndAdd(taskId, flowVersion)
}

async function pollWxLoginRequest(taskId: string, flowVersion: number) {
  if (!isWxFlowActive(taskId, flowVersion))
    return

  const controller = new AbortController()
  wxPollController = controller
  try {
    const response = await runWxLoginStatusPoll(() => api.get(`/api/wx-login/tasks/${taskId}/status`, {
      timeout: 40000,
      signal: controller.signal,
      skipErrorToast: true,
    } as any))
    if (!isWxFlowActive(taskId, flowVersion))
      return
    const status = response.data?.data?.status
    if (status === 'waiting') {
      wxStatus.value = '等待微信扫码'
    }
    else if (status === 'scanned') {
      wxStatus.value = '已扫码，请在手机上确认'
    }
    else if (status === 'authorized') {
      stopWxPolling()
      await confirmWxLogin(taskId, flowVersion)
      return
    }
    else if (['cancelled', 'expired', 'failed'].includes(status)) {
      wxError.value = '二维码已失效，请重新获取'
      return
    }
    wxPollTimer = setTimeout(() => void pollWxLogin(taskId, flowVersion), 1200)
  }
  catch (error: any) {
    if (!isWxFlowActive(taskId, flowVersion) || error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED')
      return
    wxError.value = getApiErrorMessage(error, '登录状态检查失败')
  }
  finally {
    if (wxPollController === controller)
      wxPollController = undefined
  }
}

async function pollWxLogin(taskId: string, flowVersion: number) {
  if (!isWxFlowActive(taskId, flowVersion))
    return

  const previous = wxPollInFlight
  const previousKey = wxPollKey
  if (previous) {
    await previous.catch(() => undefined)
    if (!isWxFlowActive(taskId, flowVersion))
      return
    if (previousKey === `${taskId}:${flowVersion}`)
      return
  }

  const current = pollWxLoginRequest(taskId, flowVersion)
  wxPollInFlight = current
  wxPollKey = `${taskId}:${flowVersion}`
  try {
    await current
  }
  finally {
    if (wxPollInFlight === current) {
      wxPollInFlight = undefined
      wxPollKey = ''
    }
  }
}

async function startWxLogin() {
  if (!wechatQrLoginEnabled.value) {
    activeLoginTab.value = 'code'
    return
  }
  resetWxLogin()
  const flowVersion = wxFlowVersion
  wxLoading.value = true
  try {
    const response = await api.post('/api/wx-login/tasks', { app_id: 'wx5306c5978fdb76e4' })
    const task = response.data?.data
    const taskId = String(task?.task_id || '')
    if (!taskId)
      throw new Error('未创建登录任务')
    if (flowVersion !== wxFlowVersion) {
      void api.delete(`/api/wx-login/tasks/${taskId}`, { skipErrorToast: true } as any).catch(() => undefined)
      return
    }
    wxTaskId.value = taskId
    const qrResponse = await api.get(task.qr_url, { responseType: 'blob' })
    if (!isWxFlowActive(taskId, flowVersion))
      return
    wxQrObjectUrl = URL.createObjectURL(qrResponse.data)
    wxQrUrl.value = wxQrObjectUrl
    wxStatus.value = '等待微信扫码'
    void pollWxLogin(taskId, flowVersion)
  }
  catch (error: any) {
    if (flowVersion !== wxFlowVersion)
      return
    wxError.value = getApiErrorMessage(error, '二维码获取失败')
  }
  finally {
    if (flowVersion === wxFlowVersion)
      wxLoading.value = false
  }
}

function stopQqPolling() {
  if (qqPollTimer) {
    clearTimeout(qqPollTimer)
    qqPollTimer = undefined
  }
  qqPollController?.abort()
  qqPollController = undefined
}

function resetQqLogin() {
  const taskId = qqTaskId.value
  qqFlowVersion += 1
  stopQqPolling()
  if (taskId)
    void cancelQqLoginTask(taskId)
  qqTaskId.value = ''
  qqStatus.value = ''
  qqError.value = ''
  qqQrUrl.value = ''
  qqLoading.value = false
  qqPendingCode = ''
  clearQrNameSubmitTimer()
}

function isQqFlowActive(taskId: string, flowVersion: number) {
  return flowVersion === qqFlowVersion && taskId === qqTaskId.value
}

function ensureQqApiOk(response: any, fallback: string) {
  const payload = response?.data
  if (payload?.ok === false)
    throw new Error(getApiErrorMessage(payload, fallback))
  return payload
}

async function getQqCodeAndAdd(taskId: string, flowVersion: number) {
  if (!isQqFlowActive(taskId, flowVersion))
    return
  qqLoading.value = true
  qqStatus.value = '正在获取小程序授权 Code...'
  try {
    const response = await api.post(`/api/qq-login/tasks/${taskId}/code`, undefined, { timeout: 120000 } as any)
    if (!isQqFlowActive(taskId, flowVersion))
      return
    const payload = ensureQqApiOk(response, '获取小程序授权 Code 失败')
    const code = String(payload?.data?.code || '').trim()
    const nickname = String(payload?.data?.nickname || '').trim()
    if (!code)
      throw new Error('未获取到登录 Code')
    await addQrAccount('qq', code, nickname)
  }
  catch (error: any) {
    if (isQqFlowActive(taskId, flowVersion))
      qqError.value = getApiErrorMessage(error, '获取小程序授权 Code 失败')
  }
  finally {
    if (isQqFlowActive(taskId, flowVersion))
      qqLoading.value = false
  }
}

async function cancelQqLoginTask(taskId: string) {
  if (!taskId)
    return
  try {
    const response = await api.post(`/api/qq-login/tasks/${taskId}/cancel`, undefined, {
      timeout: 120000,
      skipErrorToast: true,
    } as any)
    ensureQqApiOk(response, 'QQ 登录任务取消失败')
  }
  catch {}
}

async function pollQqLoginRequest(taskId: string, flowVersion: number) {
  if (!isQqFlowActive(taskId, flowVersion))
    return

  const controller = new AbortController()
  qqPollController = controller
  try {
    const response = await api.post(`/api/qq-login/tasks/${taskId}/status`, undefined, {
      timeout: 120000,
      signal: controller.signal,
      skipErrorToast: true,
    } as any)
    if (!isQqFlowActive(taskId, flowVersion))
      return

    const payload = ensureQqApiOk(response, 'QQ 登录状态检查失败')
    const task = payload?.data
    if (!task)
      throw new Error('QQ 登录状态返回无效')
    const status = String(task?.status || '').trim()
    const qrImage = String(task?.qr_image || '').trim()
    if (qrImage)
      qqQrUrl.value = qrImage

    if (status === 'waiting_scan') {
      qqStatus.value = '等待 QQ 扫码'
    }
    else if (status === 'scanned') {
      qqStatus.value = '已扫码，请在手机上确认'
    }
    else if (status === 'confirmed') {
      stopQqPolling()
      await getQqCodeAndAdd(taskId, flowVersion)
      return
    }
    else if (['cancelled', 'expired', 'failed'].includes(status)) {
      qqError.value = '二维码已失效，请重新获取'
      return
    }
    if (!status) {
      qqError.value = 'QQ 登录状态异常，请重新获取二维码'
      return
    }
    qqPollTimer = setTimeout(() => void pollQqLogin(taskId, flowVersion), 1200)
  }
  catch (error: any) {
    if (!isQqFlowActive(taskId, flowVersion) || error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED')
      return
    qqError.value = getApiErrorMessage(error, 'QQ 登录状态检查失败')
  }
  finally {
    if (qqPollController === controller)
      qqPollController = undefined
  }
}

async function pollQqLogin(taskId: string, flowVersion: number) {
  if (!isQqFlowActive(taskId, flowVersion))
    return

  const previous = qqPollInFlight
  const previousKey = qqPollKey
  if (previous) {
    await previous.catch(() => undefined)
    if (!isQqFlowActive(taskId, flowVersion))
      return
    if (previousKey === `${taskId}:${flowVersion}`)
      return
  }

  const current = pollQqLoginRequest(taskId, flowVersion)
  qqPollInFlight = current
  qqPollKey = `${taskId}:${flowVersion}`
  try {
    await current
  }
  finally {
    if (qqPollInFlight === current) {
      qqPollInFlight = undefined
      qqPollKey = ''
    }
  }
}

async function startQqLogin() {
  if (!qqQrLoginEnabled.value) {
    activeLoginTab.value = 'code'
    return
  }
  resetQqLogin()
  const flowVersion = qqFlowVersion
  qqLoading.value = true
  try {
    const response = await api.post('/api/qq-login/tasks')
    const payload = ensureQqApiOk(response, 'QQ 登录二维码获取失败')
    const task = payload?.data
    const taskId = String(task?.task_id || '')
    const qrImage = String(task?.qr_image || '')
    if (!taskId || !qrImage)
      throw new Error('未创建 QQ 登录任务')
    if (flowVersion !== qqFlowVersion)
      return
    qqTaskId.value = taskId
    qqQrUrl.value = qrImage
    qqStatus.value = '等待 QQ 扫码'
    void pollQqLogin(taskId, flowVersion)
  }
  catch (error: any) {
    if (flowVersion === qqFlowVersion)
      qqError.value = getApiErrorMessage(error, 'QQ 登录二维码获取失败')
  }
  finally {
    if (flowVersion === qqFlowVersion)
      qqLoading.value = false
  }
}

function close() {
  resetWxLogin()
  resetQqLogin()
  if (captureActive.value)
    void stopCapture()
  resetCapture()
  emit('close')
}

watch(() => props.show, (newVal) => {
  if (newVal) {
    errorMessage.value = ''
    activeLoginTab.value = 'code'
    resetWxLogin()
    void loadLoginSettings()
    if (props.editData) {
      form.name = props.editData.name || ''
      // 旧 Code 已被消费，不回填，避免误保存失效凭证；空着可直接抓新 Code。
      form.code = ''
      form.platform = props.editData.platform || 'qq'
    }
    else {
      form.name = ''
      form.code = ''
      form.platform = 'qq'
    }
  }
})

watch(activeLoginTab, (tab) => {
  if (tab === 'wx_qr' && wechatQrLoginEnabled.value && !wxTaskId.value)
    void startWxLogin()
  else if (tab === 'wx_qr' && !wechatQrLoginEnabled.value)
    activeLoginTab.value = 'code'
  else if (tab === 'qq_qr' && qqQrLoginEnabled.value && !qqTaskId.value)
    void startQqLogin()
  else if (tab === 'qq_qr' && !qqQrLoginEnabled.value)
    activeLoginTab.value = 'code'
  if (tab !== 'wx_qr')
    resetWxLogin()
  if (tab !== 'qq_qr')
    resetQqLogin()
})

watch(() => form.name, (name) => {
  clearQrNameSubmitTimer()
  if (!name.trim())
    return
  const platform = activeLoginTab.value === 'wx_qr'
    ? 'wx'
    : activeLoginTab.value === 'qq_qr' ? 'qq' : undefined
  if (!platform || !(platform === 'wx' ? wxPendingCode : qqPendingCode))
    return
  qrNameSubmitTimer = setTimeout(() => void submitPendingQrAccount(platform), 800)
})

onBeforeUnmount(() => {
  resetWxLogin()
  resetQqLogin()
  stopCapturePolling()
})
</script>

<template>
  <NModal
    :show="show"
    :mask-closable="!loading && !wxLoading && !qqLoading"
    :close-on-esc="!loading && !wxLoading && !qqLoading"
    @update:show="value => !value && close()"
  >
    <NCard
      class="account-modal-card"
      :title="editData ? '编辑账号' : '添加账号'"
      :bordered="false"
      :closable="!loading && !wxLoading && !qqLoading"
      @close="close"
    >
      <div class="account-modal-content dialog-scroll overflow-y-auto">
        <!-- 错误信息 -->
        <div v-if="errorMessage" class="mb-4 rounded-xl p-3 text-sm" style="background: rgba(239, 68, 68, 0.1); color: #ef4444">
          {{ errorMessage }}
        </div>

        <NTabs v-if="loginSettingsLoaded" v-model:value="activeLoginTab" class="mb-4" type="line">
          <NTab name="code">
            输入 Code 登录
          </NTab>
          <NTab v-if="wechatQrLoginEnabled" name="wx_qr">
            微信扫码登录
          </NTab>
          <NTab v-if="qqQrLoginEnabled" name="qq_qr">
            QQ扫码登录
          </NTab>
        </NTabs>

        <div v-if="activeLoginTab === 'code'" class="space-y-4">
          <BaseInput
            v-if="!editData"
            v-model="form.name"
            label="账号备注（必填）"
            placeholder="请输入账号备注"
            class="farm-input"
          />

          <div v-if="!editData" class="capture-switch">
            <button
              type="button"
              class="capture-switch-btn"
              :class="{ 'capture-switch-btn--on': form.platform === 'qq' }"
              @click="switchCapturePlatform('qq')"
            >
              <span class="capture-switch-title">QQ 小程序</span>
              <span class="capture-switch-sub">
                {{ captureInfo.qq?.running ? 'QQ 已运行' : 'QQ 未检测到' }}{{ captureInfo.code ? ' · 已抓到 Code' : '' }}
              </span>
            </button>
            <button
              type="button"
              class="capture-switch-btn"
              :class="{ 'capture-switch-btn--on': form.platform === 'wx' }"
              @click="switchCapturePlatform('wx')"
            >
              <span class="capture-switch-title">微信小程序</span>
              <span class="capture-switch-sub">
                {{ captureInfo.wechat?.running ? '微信已运行' : '微信未检测到' }}{{ captureInfo.wxCode ? ' · 已抓到 Code' : '' }}
              </span>
            </button>
          </div>

          <div v-if="form.platform === 'qq'" class="capture-box">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="text-sm font-medium">
                  QQ 抓 Code
                </div>
                <div class="mt-1 space-y-0.5 text-xs opacity-80">
                  <div>
                    本机 QQ：
                    <span :style="{ color: captureInfo.qq?.running ? '#16a34a' : '#dc2626' }">
                      {{ captureInfo.qq?.running ? '已运行' : '未检测到' }}
                    </span>
                    <template v-if="captureInfo.proxy?.running">
                      · 代理 {{ captureInfo.proxy.port }}
                    </template>
                  </div>
                  <div>
                    QQ Code：
                    <span :style="{ color: captureInfo.code ? '#16a34a' : '#6b7280' }">
                      {{ captureInfo.code ? '已抓到' : '等待抓取' }}
                    </span>
                    <template v-if="captureInfo.code">
                      · {{ captureTimeLabel('qq') }}
                    </template>
                  </div>
                  <div>
                    根证书：
                    <span :style="{ color: caTrusted ? '#16a34a' : '#dc2626' }">
                      {{ caTrusted ? `已信任（${captureInfo.ca?.scope || '本机'}）` : '未信任' }}
                    </span>
                    <template v-if="captureInfo.windows && captureInfo.proxy?.systemProxyOn">
                      · 系统代理已接管
                    </template>
                  </div>
                </div>
                <p class="mt-2 text-xs opacity-70">
                  在 QQ 里重新打开「经典农场」小程序，抓到的 QQ Code 只会填进 QQ 账号；代理和证书与微信共用一套，不用重复安装。
                </p>
              </div>
              <div class="flex shrink-0 gap-2">
                <BaseButton v-if="captureInfo.windows && !caTrusted" variant="outline" :loading="captureLoading" @click="installCert">
                  安装证书
                </BaseButton>
                <BaseButton v-if="!captureActive" variant="outline" :loading="captureLoading" @click="startCapture">
                  开始抓取
                </BaseButton>
                <BaseButton v-else variant="outline" @click="stopCapture">
                  停止
                </BaseButton>
              </div>
            </div>
            <p v-if="captureMessage" class="mt-2 text-xs capture-hint">
              {{ captureMessage }}
            </p>
            <p v-if="captureVisibleError" class="mt-1 text-xs text-red-500">
              {{ captureVisibleError }}
            </p>
            <p v-if="editData && !form.code" class="mt-1 text-xs opacity-60">
              旧 Code 已被登录流程消费，编辑时不再回填；点「开始抓取」拿到新 Code 会自动写回该账号。
            </p>
          </div>

          <div v-else class="capture-box">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="text-sm font-medium">
                  微信抓 Code
                </div>
                <div class="mt-1 space-y-0.5 text-xs opacity-80">
                  <div>
                    本机微信：
                    <span :style="{ color: captureInfo.wechat?.running ? '#16a34a' : '#dc2626' }">
                      {{ captureInfo.wechat?.running ? `已运行（${captureInfo.wechat?.exe || 'Weixin'}）` : '未检测到' }}
                    </span>
                    <template v-if="captureInfo.proxy?.running">
                      · 代理 {{ captureInfo.proxy.port }}
                    </template>
                  </div>
                  <div>
                    微信 Code：
                    <span :style="{ color: captureInfo.wxCode ? '#16a34a' : '#6b7280' }">
                      {{ captureInfo.wxCode ? '已抓到' : '等待抓取' }}
                    </span>
                    <template v-if="captureInfo.wxCode">
                      · {{ captureTimeLabel('wx') }}
                    </template>
                  </div>
                  <div>
                    微信 openID：
                    <span :style="{ color: captureInfo.wxOpenId ? '#16a34a' : '#dc2626' }">
                      {{ captureInfo.wxOpenId ? '已抓到' : '未抓到（没有 openID 微信侧握手会 400）' }}
                    </span>
                  </div>
                  <div>
                    根证书：
                    <span :style="{ color: caTrusted ? '#16a34a' : '#dc2626' }">
                      {{ caTrusted ? `已信任（${captureInfo.ca?.scope || '本机'}）` : '未信任' }}
                    </span>
                    <template v-if="captureInfo.windows && captureInfo.proxy?.systemProxyOn">
                      · 系统代理已接管
                    </template>
                  </div>
                </div>
                <p class="mt-2 text-xs opacity-70">
                  在微信里重新打开「经典农场」小游戏，抓到的微信 Code 和 openID 只会填进微信账号；Code 一次性且几分钟就过期，抓到后请尽快保存并启动。
                </p>
              </div>
              <div class="flex shrink-0 gap-2">
                <BaseButton v-if="captureInfo.windows && !caTrusted" variant="outline" :loading="captureLoading" @click="installCert">
                  安装证书
                </BaseButton>
                <BaseButton v-if="!captureActive" variant="outline" :loading="captureLoading" @click="startCapture">
                  开始抓取
                </BaseButton>
                <BaseButton v-else variant="outline" @click="stopCapture">
                  停止
                </BaseButton>
              </div>
            </div>
            <p v-if="captureMessage" class="mt-2 text-xs capture-hint">
              {{ captureMessage }}
            </p>
            <p v-if="captureVisibleError" class="mt-1 text-xs text-red-500">
              {{ captureVisibleError }}
            </p>
            <p v-if="editData && !form.code" class="mt-1 text-xs opacity-60">
              旧 Code 已被登录流程消费，编辑时不再回填；点「开始抓取」拿到新 Code 会自动写回该账号。
            </p>
          </div>

          <BaseTextarea
            v-model="form.code"
            :label="form.platform === 'wx' ? 'Code（微信）' : 'Code（QQ）'"
            placeholder="请输入登录 Code"
            :rows="3"
            class="farm-input"
          />

          <div class="flex justify-end gap-2 pt-4">
            <BaseButton variant="outline" @click="close">
              取消
            </BaseButton>
            <BaseButton variant="primary" :loading="loading" @click="submitManual">
              {{ editData ? '保存' : '添加' }}
            </BaseButton>
          </div>
        </div>
        <div v-else-if="activeLoginTab === 'wx_qr'" class="space-y-4" role="tabpanel" aria-label="微信扫码登录">
          <BaseInput
            v-model="form.name"
            label="账号备注（可留空）"
            placeholder="留空时使用微信昵称"
            class="farm-input"
          />
          <div class="min-h-64 flex flex-col items-center justify-center gap-3">
            <div v-if="wxQrUrl" class="bg-white p-2">
              <img :src="wxQrUrl" alt="微信登录二维码" class="h-52 w-52">
            </div>
            <div v-else class="h-52 w-52 flex items-center justify-center text-sm opacity-60">
              {{ wxLoading ? '正在获取二维码...' : '二维码不可用' }}
            </div>
            <p class="text-sm" :style="{ color: 'var(--theme-text)' }">
              {{ wxStatus }}
            </p>
            <p v-if="wxError" class="text-sm text-red-500">
              {{ wxError }}
            </p>
          </div>
          <div class="flex justify-end gap-2">
            <BaseButton variant="outline" @click="startWxLogin">
              刷新二维码
            </BaseButton>
            <BaseButton variant="outline" @click="close">
              取消
            </BaseButton>
          </div>
        </div>
        <div v-else-if="activeLoginTab === 'qq_qr'" class="space-y-4" role="tabpanel" aria-label="QQ扫码登录">
          <BaseInput
            v-model="form.name"
            label="账号备注（可留空）"
            placeholder="留空时使用 QQ 昵称"
            class="farm-input"
          />
          <div class="min-h-64 flex flex-col items-center justify-center gap-3">
            <div v-if="qqQrUrl" class="bg-white p-2">
              <img :src="qqQrUrl" alt="QQ登录二维码" class="h-52 w-52">
            </div>
            <div v-else class="h-52 w-52 flex items-center justify-center text-sm opacity-60">
              {{ qqLoading ? '正在获取二维码...' : '二维码不可用' }}
            </div>
            <p class="text-sm" :style="{ color: 'var(--theme-text)' }">
              {{ qqStatus }}
            </p>
            <p v-if="qqError" class="text-sm text-red-500">
              {{ qqError }}
            </p>
          </div>
          <div class="flex justify-end gap-2">
            <BaseButton variant="outline" :loading="qqLoading" @click="startQqLogin">
              刷新二维码
            </BaseButton>
            <BaseButton variant="outline" @click="close">
              取消
            </BaseButton>
          </div>
        </div>
      </div>
    </NCard>
  </NModal>
</template>

<style scoped>
.account-modal-card {
  width: min(448px, calc(100vw - 32px));
}

.account-modal-content {
  max-height: calc(90vh - 100px);
}

.capture-box {
  padding: 12px;
  border-radius: 12px;
  border: 1px solid var(--theme-border, rgba(15, 23, 42, 0.12));
  background: var(--theme-surface-soft, rgba(15, 23, 42, 0.03));
}

.capture-hint {
  color: var(--theme-text-secondary, #64748b);
}
</style>

<style scoped>
.capture-switch { display: flex; gap: 8px; }
.capture-switch-btn { flex: 1; padding: 8px 12px; border: 1px solid rgba(107, 114, 128, 0.25); border-radius: 10px; background: transparent; text-align: left; cursor: pointer; }
.capture-switch-btn--on { border-color: #10b981; background: rgba(16, 185, 129, 0.08); }
.capture-switch-title { display: block; font-size: 13px; font-weight: 600; }
.capture-switch-sub { display: block; margin-top: 2px; font-size: 11px; opacity: 0.7; }
</style>
