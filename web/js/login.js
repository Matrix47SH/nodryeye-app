import { api, getApiMode } from '/lib/api.js'

const loginForm = document.getElementById('loginForm')
const registerForm = document.getElementById('registerForm')
const loginError = document.getElementById('loginError')
const registerError = document.getElementById('registerError')
const loginSubmit = document.getElementById('loginSubmit')
const registerSubmit = document.getElementById('registerSubmit')
const toggleRegister = document.getElementById('toggleRegister')

/** 已登录则直接进工作台 */
if (localStorage.getItem('dryeye_token')) {
  location.href = '/app.html'
}

// 数据源提示只在本地开发时显示；生产环境不需要暴露 mock 开关
const modeBox = document.getElementById('apiModeBox')
const mode = getApiMode()
if (modeBox) {
  if (mode === 'mock' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    modeBox.hidden = true
  } else {
    modeBox.hidden = false
    document.getElementById('apiModeLabel').textContent = mode
  }
}

function showError(node, message) {
  node.textContent = message
  node.hidden = false
}

function hideError(node) {
  node.hidden = true
}

function setBusy(button, busy, label) {
  button.disabled = busy
  button.textContent = busy ? label : button.dataset.label || button.textContent
}

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault()
  hideError(loginError)

  const phone = document.getElementById('phone').value.trim()
  const password = document.getElementById('password').value

  if (!/^1\d{10}$/.test(phone)) {
    showError(loginError, '请输入 11 位手机号')
    return
  }
  if (!password) {
    showError(loginError, '请输入密码')
    return
  }

  loginSubmit.dataset.label = '登录'
  setBusy(loginSubmit, true, '登录中')

  try {
    await api.login(phone, password)
    location.href = '/app.html'
  } catch (err) {
    showError(loginError, err.message || '登录失败')
    setBusy(loginSubmit, false)
  }
})

registerForm.addEventListener('submit', async (e) => {
  e.preventDefault()
  hideError(registerError)

  const name = document.getElementById('regName').value.trim()
  const phone = document.getElementById('regPhone').value.trim()
  const password = document.getElementById('regPassword').value
  const inviteCode = document.getElementById('regInvite').value.trim()

  if (!name) return showError(registerError, '请填写姓名')
  if (!/^1\d{10}$/.test(phone)) return showError(registerError, '请输入 11 位手机号')
  if (password.length < 8) return showError(registerError, '密码至少 8 位')
  if (!inviteCode) return showError(registerError, '请输入邀请码')

  registerSubmit.dataset.label = '注册并登录'
  setBusy(registerSubmit, true, '注册中')

  try {
    await api.register({ name, phone, password, inviteCode })
    location.href = '/app.html'
  } catch (err) {
    showError(registerError, err.message || '注册失败')
    setBusy(registerSubmit, false)
  }
})

toggleRegister.addEventListener('click', () => {
  const showing = !registerForm.hidden
  registerForm.hidden = showing
  loginForm.hidden = !showing
  toggleRegister.textContent = showing ? '没有账号？用邀请码注册' : '已有账号？返回登录'
})
