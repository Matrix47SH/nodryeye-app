/**
 * 一次性脚本：给 doctor 云函数插入护理方案 action
 *
 * 新增：createCarePlan / listCarePlans / updateCarePlanStatus
 */

const fs = require('fs')
const path = require('path')

const FILE = path.join(__dirname, '..', 'cloud', 'functions', 'doctor', 'index.js')
let src = fs.readFileSync(FILE, 'utf-8')

if (src.includes('async function createCarePlan')) {
  console.log('skip：已存在 createCarePlan')
  process.exit(0)
}

const NEW_FUNCTIONS = `
/**
 * 开具护理方案
 *
 * items: [{ category, item_name, instruction, freq_per_day, duration_days }]
 * 开方案后写入 care_plan，患者端 getCarePlan 立即可见。
 */
async function createCarePlan(event, payload) {
  const actor = await requireDoctor(event)
  const patientId = String(payload.patientId || '')
  const title = String(payload.title || '').trim().slice(0, 50)
  const items = Array.isArray(payload.items) ? payload.items : []

  if (!patientId) return fail('缺少患者标识')
  if (!title) return fail('请填写方案名称')

  await assertPatientInScope(actor, patientId)

  const normalized = items
    .filter((i) => i && i.item_name)
    .map((i) => ({
      category: ['drug', 'device', 'home', 'self'].includes(i.category) ? i.category : 'self',
      item_name: String(i.item_name).slice(0, 30),
      instruction: String(i.instruction || '').slice(0, 100),
      freq_per_day: Math.max(1, Math.min(10, Number(i.freq_per_day) || 1)),
      duration_days: Math.max(1, Math.min(365, Number(i.duration_days) || 30)),
    }))

  if (normalized.length === 0) return fail('请至少添加一项护理内容')

  const now = Date.now()
  const startDate = today()
  const maxDuration = normalized.reduce((m, i) => Math.max(m, i.duration_days), 30)
  const endDate = formatDate(new Date(Date.now() + maxDuration * 86400000))

  // 同一患者的旧方案置为 ended
  const oldRes = await db.collection('care_plan')
    .where({ patient_id: patientId, status: 'active' })
    .limit(20)
    .get()
  for (const old of oldRes.data || []) {
    await db.collection('care_plan').doc(old._id).update({
      data: { status: 'ended', ended_at: now, updated_at: now },
    })
  }

  const addRes = await db.collection('care_plan').add({
    data: {
      doctor_id: actor.sid,
      patient_id: patientId,
      doctor_name: actor.name || '',
      title,
      items: normalized,
      start_date: startDate,
      end_date: endDate,
      status: 'active',
      created_at: now,
      updated_at: now,
    },
  })

  return { planId: addRes._id, title, items: normalized, startDate, endDate }
}

/**
 * 方案列表（医生视角，可按患者过滤）
 */
async function listCarePlans(event, payload) {
  const actor = await requireDoctor(event)
  const patientId = String(payload.patientId || '')

  const where = { doctor_id: actor.sid }
  if (patientId) where.patient_id = patientId

  const res = await db.collection('care_plan')
    .where(where)
    .orderBy('start_date', 'desc')
    .limit(100)
    .get()

  return { plans: res.data || [] }
}

/**
 * 启用 / 停用方案
 */
async function updateCarePlanStatus(event, payload) {
  const actor = await requireDoctor(event)
  const planId = String(payload.planId || '')
  const status = payload.status === 'active' ? 'active' : 'ended'
  if (!planId) return fail('缺少方案标识')

  const res = await db.collection('care_plan').doc(planId).get().catch(() => null)
  const plan = res && res.data
  if (!plan) return fail('方案不存在')
  if (plan.doctor_id !== actor.sid) {
    const err = new Error('无权操作该方案')
    err.statusCode = 403
    throw err
  }

  await db.collection('care_plan').doc(planId).update({
    data: {
      status,
      updated_at: Date.now(),
      ...(status === 'ended' ? { ended_at: Date.now() } : {}),
    },
  })

  return { planId, status }
}
`

const ANCHOR = `  listThreads,
  getMessages,
  replyMessage,
  resolveThread,
}`

const NEW_ROUTE = `  listThreads,
  getMessages,
  replyMessage,
  resolveThread,
  createCarePlan,
  listCarePlans,
  updateCarePlanStatus,
}`

if (!src.includes(ANCHOR)) {
  console.error('FAIL：找不到路由锚点')
  process.exit(1)
}

src = src.replace(ANCHOR, NEW_FUNCTIONS.trimStart() + '\n' + NEW_ROUTE)

fs.writeFileSync(FILE, src, 'utf-8')
console.log('ok：已插入 createCarePlan / listCarePlans / updateCarePlanStatus')
