import { api, el, clear, showError } from '/lib/api.js'

/**
 * Admin：运营数据概览
 *
 * 卡片式关键指标：患者总数 / 用户账号数 / 机构数 / 待审批数，
 * 附近 7 天新增（患者、用户账号）。
 */
export async function renderAdminOverview(container) {
  clear(container)
  container.appendChild(buildHead())

  const body = el('div')
  container.appendChild(body)
  body.appendChild(el('div', 'loading', '加载中…'))

  let stats
  try {
    stats = await api.adminStats()
  } catch (err) {
    showError(body, `加载失败：${err.message}`)
    return
  }

  clear(body)
  body.appendChild(buildStatGrid(stats))
}

/* ------------------------------------------------------------------ */

function buildHead() {
  const head = el('header', 'page-head')
  head.appendChild(el('span', 't-eyebrow', 'ADMIN · 运营概览'))

  const d = new Date()
  head.appendChild(el('h1', 't-title page-title', '运营数据概览'))
  head.appendChild(
    el(
      'p',
      't-sub page-sub',
      `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 患者、用户账号、机构与待审批一览`
    )
  )
  return head
}

function buildStatGrid(s) {
  const grid = el('div', 'stat-grid')

  grid.appendChild(
    stat('患者总数', s.patientCount, '位', `近 7 天新增 ${s.newPatients7d} 位`)
  )
  grid.appendChild(
    stat('用户账号数', s.staffCount, '人', `近 7 天新增 ${s.newStaff7d} 人`, 'stat--accent')
  )
  grid.appendChild(
    stat('机构数', s.orgCount, '家', '医院 / 经销商 / 连锁药房')
  )
  grid.appendChild(
    stat('待审批', s.pendingApprovals, '项', '自定义分类与项目待审核', 'stat--warn')
  )

  return grid
}

function stat(label, value, unit, hint, extraClass = '') {
  const box = el('div', `stat ${extraClass}`)
  box.appendChild(el('span', 'stat-label', label))

  const v = el('span', 'stat-value tnum', value)
  if (unit) {
    v.appendChild(el('span', 'stat-unit', unit))
  }
  box.appendChild(v)

  if (hint) box.appendChild(el('span', 'stat-hint', hint))
  return box
}
