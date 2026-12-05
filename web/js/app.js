import { api, getProfile, getToken, clearSession, el, clear } from '/lib/api.js'
import { renderDashboard } from './views/dashboard.js'
import { renderPatients } from './views/patients.js'
import { renderPatientDetail } from './views/patient-detail.js'
import { renderThreads } from './views/threads.js'
import { renderApprovals } from './views/approvals.js'
import { renderAdminOverview } from './views/admin-overview.js'
import { renderStaff } from './views/staff.js'
import { renderOrgs } from './views/orgs.js'
import { renderProducts } from './views/products.js'
import { renderInterventionItems } from './views/intervention-items.js'
import { renderTerminals } from './views/terminals.js'
import { renderDeoStats } from './views/deo-stats.js'
import { renderTerminalStats } from './views/terminal-stats.js'
import { renderTerminalPatients } from './views/terminal-patients.js'
import { renderSlides } from './views/slides.js'
import { renderFeedbacks } from './views/feedbacks.js'
import { renderTerminalReports } from './views/terminal-reports.js'

const content = document.getElementById('content')
const navMenu = document.getElementById('navMenu')

/* ------------------------------------------------------------------ */
/* 角色 → 视图集                                                        */
/* ------------------------------------------------------------------ */

/**
 * 每个角色一套完全独立的界面：
 *   nav    侧栏导航（顺序即展示顺序）
 *   routes 该角色可访问的视图（不在表内的路由一律重定向到 home）
 *   home   该角色的落地页
 *
 * patientDetail 是 patients 的子路由（#/patients/:id），归医生角色。
 */
const ROLE_VIEWS = {
  doctor: {
    home: 'dashboard',
    nav: [
      { view: 'dashboard', icon: '◧', label: '工作台' },
      { view: 'patients', icon: '☰', label: '我的患者' },
      { view: 'threads', icon: '✉', label: '咨询消息', badgeId: 'threadBadge' },
    ],
    routes: {
      dashboard: renderDashboard,
      patients: renderPatients,
      patientDetail: renderPatientDetail,
      threads: renderThreads,
    },
  },
  admin: {
    home: 'adminOverview',
    nav: [
      { view: 'adminOverview', icon: '◧', label: '运营概览' },
      { view: 'slides', icon: '◐', label: '开屏图文' },
      { view: 'feedbacks', icon: '✉', label: '反馈 · 需求墙' },
      // 会话监管：全量医患 / 终端 / 经销商会话，运营可代回复（fromRole 记为 doctor）
      { view: 'threads', icon: '☏', label: '会话监管', badgeId: 'threadBadge' },
      { view: 'approvals', icon: '✓', label: '项目审批' },
      { view: 'interventionItems', icon: '☷', label: '干预项目管理' },
      { view: 'staff', icon: '☰', label: '用户账号管理' },
      { view: 'orgs', icon: '⌂', label: '机构管理' },
      { view: 'products', icon: '◈', label: '产品管理' },
      { view: 'terminals', icon: '▣', label: '终端管理' },
    ],
    routes: {
      adminOverview: renderAdminOverview,
      slides: renderSlides,
      feedbacks: renderFeedbacks,
      threads: renderThreads,
      approvals: renderApprovals,
      interventionItems: renderInterventionItems,
      staff: renderStaff,
      orgs: renderOrgs,
      products: renderProducts,
      terminals: renderTerminals,
    },
  },
  distributor: {
    home: 'deoStats',
    nav: [
      { view: 'deoStats', icon: '◧', label: '经销商统计' },
      // 患者咨询（需求 11）：仅显示已获批沟通权限患者的经销商型会话
      { view: 'threads', icon: '✉', label: '患者咨询', badgeId: 'threadBadge' },
    ],
    routes: { deoStats: renderDeoStats, threads: renderThreads },
  },
  terminal: {
    home: 'terminalStats',
    nav: [
      { view: 'terminalStats', icon: '◧', label: '终端统计' },
      { view: 'terminalPatients', icon: '☰', label: '终端患者' },
      { view: 'terminalReports', icon: '▤', label: '门店上报' },
      { view: 'threads', icon: '✉', label: '患者咨询', badgeId: 'threadBadge' },
    ],
    // patientDetail：终端患者表昵称点进详情（热力图 / 干预默认可见，
    // 检查报告与用药记录按患者授权展示，见 views/patient-detail.js）
    routes: {
      terminalStats: renderTerminalStats,
      terminalPatients: renderTerminalPatients,
      terminalReports: renderTerminalReports,
      threads: renderThreads,
      patientDetail: renderPatientDetail,
    },
  },
}

/** 当前登录角色（无缓存时按医生兜底） */
function currentRole() {
  const role = getProfile()?.role
  return ROLE_VIEWS[role] ? role : 'doctor'
}

/** 当前角色的视图集 */
function currentViews() {
  return ROLE_VIEWS[currentRole()]
}

/* ------------------------------------------------------------------ */
/* 动态侧栏                                                            */
/* ------------------------------------------------------------------ */

/** 已渲染导航的角色 —— 角色没变不重绘，避免每次路由都重建角标 */
let renderedRole = ''

/**
 * 按角色渲染侧栏
 * @returns {boolean} 是否发生了重绘
 */
function ensureNav() {
  const role = currentRole()
  if (role === renderedRole) return false
  renderedRole = role
  renderNav(ROLE_VIEWS[role])
  return true
}

function renderNav(views) {
  clear(navMenu)
  views.nav.forEach((item) => {
    const link = el('a', 'nav-item')
    link.href = `#/${item.view}`
    link.dataset.view = item.view
    link.appendChild(el('span', 'nav-item-icon', item.icon))
    link.appendChild(el('span', 'nav-item-label', item.label))

    if (item.badgeId) {
      const badge = el('span', 'nav-badge')
      badge.id = item.badgeId
      badge.hidden = true
      badge.textContent = '0'
      link.appendChild(badge)
    }

    navMenu.appendChild(link)
  })
}

/* ------------------------------------------------------------------ */
/* 路由                                                                */
/* ------------------------------------------------------------------ */

async function router() {
  if (!getToken()) {
    location.href = '/login.html'
    return
  }

  const views = currentViews()
  ensureNav()

  const hash = location.hash.replace('#/', '') || views.home
  const [view, ...params] = hash.split('/')

  // 患者详情用 #/patients/:id —— 有子路径时走详情视图
  const isDetail = view === 'patients' && params.length > 0 && views.routes.patientDetail
  const render = isDetail ? views.routes.patientDetail : views.routes[view]

  // 无权访问的视图 → 重定向到该角色的落地页
  if (!render) {
    location.hash = `#/${views.home}`
    return
  }

  const paramsObj = Object.fromEntries(params.map((p, i) => [i === 0 ? 'id' : `p${i}`, p]))

  // 导航高亮
  navMenu.querySelectorAll('.nav-item').forEach((item) => {
    item.classList.toggle('is-active', item.dataset.view === view)
  })

  clear(content)
  const loading = el('div', 'loading')
  loading.appendChild(el('span', 'spinner'))
  loading.appendChild(document.createTextNode('加载中'))
  content.appendChild(loading)

  try {
    await render(content, paramsObj)
  } catch (err) {
    clear(content)
    const box = el('div', 'notice notice--danger')
    box.textContent = err.message || '加载失败'
    content.appendChild(box)
  }
}

window.addEventListener('hashchange', router)

/* ------------------------------------------------------------------ */
/* 侧边栏个人信息                                                        */
/* ------------------------------------------------------------------ */

async function loadMe() {
  let profile = getProfile()

  try {
    profile = await api.me()
  } catch {
    // mock 之外取不到就用缓存
  }

  if (!profile) return

  document.getElementById('navName').textContent = profile.name || '用户'
  document.getElementById('navTitle').textContent =
    [profile.title, profile.hospital].filter(Boolean).join(' · ') || '—'
  document.getElementById('navAvatar').textContent = (profile.name || '用').slice(0, 1)

  // 资料里的角色与当前导航不一致（本地缓存缺失/过期补齐）→ 重绘导航并重进落地页
  if (ensureNav()) router()
}

/** 未读咨询数 → 侧栏角标（仅医生角色有该角标） */
async function loadThreadBadge() {
  const badge = document.getElementById('threadBadge')
  if (!badge) return

  try {
    const res = await api.threads()
    const unread = (res.threads || []).reduce((sum, t) => sum + (t.unread || 0), 0)
    badge.textContent = unread > 99 ? '99+' : unread
    badge.hidden = unread === 0
  } catch {
    // 静默失败
  }
}

/* ------------------------------------------------------------------ */
/* 退出                                                                */
/* ------------------------------------------------------------------ */

document.getElementById('logoutBtn').addEventListener('click', () => {
  clearSession()
  location.href = '/login.html'
})

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

// 先跑 router 把导航渲染出来，角标元素才存在
router()
loadMe()
loadThreadBadge()
