#!/usr/bin/env node
/**
 * Seed：开屏 Hero 图文（onboarding_slide）
 *
 * 背景：
 *   onboarding_slide 集合此前有「患者端读」没有「admin 写」——
 *   线上集合是空的，开屏页永远直接跳首页，运营位形同虚设。
 *   本轮补上 admin CRUD（cloud/functions/_shared/slides.js + 后台页面），
 *   并用这个脚本灌一批初始内容，避免上线后开屏是空的。
 *
 * 内容口径（重要）：
 *   tip 类的干眼知识必须**表述保守、只讲通用养护常识**，
 *   不写诊断结论、不写疗效承诺、不写用药方案。
 *   依据：医疗健康类小程序的内容审核对「疗效承诺」与「诊断建议」敏感，
 *   患者端同时有专业咨询入口（眼科专家），健康常识只做科普引导。
 *
 * 幂等：按 title 判断。已存在则更新字段，不重复插入。
 *
 * 用法：node scripts/seed-slides.js [--dry-run]
 */

const { execFileSync } = require('child_process')

const ENV_ID = process.env.ENV_ID || 'cloud1-d0gvqdxr91c6cf63c'
const COLLECTION = 'onboarding_slide'

/**
 * 初始开屏内容（5 屏）
 *
 * 前 2 屏讲产品（brand / feature），后 3 屏是干眼养护常识（tip）。
 * 顺序即 order —— 患者端按 order 升序展示。
 */
const SLIDES = [
  {
    _id: 'seedslide000000000000001',
    title: '不干眼星球',
    subtitle: '为干眼患者而生的每日观察 · 让数据替代回忆',
    link: '',
    image_url: '',
    theme: 'brand',
    kind: 'brand',
    order: 0,
    enabled: true,
  },
  {
    _id: 'seedslide000000000000002',
    title: '30 秒记下此刻感受',
    subtitle: '把「今天眼睛什么感觉」变成可对比的数据',
    link: '/pages/quick-log/index',
    image_url: '',
    theme: 'moss',
    kind: 'feature',
    order: 1,
    enabled: true,
  },
  {
    _id: 'seedslide000000000000003',
    title: '看得到的变化',
    subtitle: '连续记录两周，就能看到你自己的症状前后对比',
    link: '/pages/trend/index',
    image_url: '',
    theme: 'night',
    kind: 'feature',
    order: 2,
    enabled: true,
  },
  {
    _id: 'seedslide000000000000004',
    title: '热敷要温热，不要烫',
    subtitle: '睑缘需要的是持续温热，不是高温刺激',
    body:
      '睑板腺开口需要的是持续温热感，过烫反而会加重炎症反应。\n\n' +
      '做法：\n' +
      '1. 温度控制在 40-42℃（皮肤感到舒适、不烫）\n' +
      '2. 每次 10-15 分钟\n' +
      '3. 每天 1-2 次，最好在睡前\n\n' +
      '热敷后轻轻沿睫毛方向按压睑缘，帮助腺体排出分泌物。\n' +
      '如果眼睛有明显红肿或疼痛，先暂停热敷并咨询医生。',
    link: '',
    image_url: '',
    theme: 'warm',
    kind: 'tip',
    order: 3,
    enabled: true,
  },
  {
    _id: 'seedslide000000000000005',
    title: '盯着屏幕时，记得有意识眨眼',
    subtitle: '专注看屏幕会让人眨眼次数下降，眼睛更容易干涩',
    body:
      '正常情况下人每分钟眨眼 15-20 次；专注看屏幕时会下降到 5 次以下。\n' +
      '眨眼次数减少，泪膜蒸发加快，眼睛就更容易干涩、有异物感。\n\n' +
      '做法：\n' +
      '1. 用「20-20-20」法则：每 20 分钟，看 20 英尺（约 6 米）远，持续 20 秒\n' +
      '2. 每隔一段时间有意识地完整眨眼 10 次（上下眼睑完全闭合）\n' +
      '3. 屏幕略低于视线高度，减少眼裂暴露面积\n\n' +
      '空调房里可以放一盆水或加湿器，减少泪液蒸发。',
    link: '',
    image_url: '',
    theme: 'brand',
    kind: 'tip',
    order: 4,
    enabled: true,
  },
]

/* ------------------------------------------------------------------ */
/* tcb CLI 封装                                                        */
/* ------------------------------------------------------------------ */

function nosql(tableName, commandType, command) {
  const payload = JSON.stringify([
    { TableName: tableName, CommandType: commandType, Command: JSON.stringify(command) },
  ])
  const out = execFileSync(
    'tcb',
    ['db', 'nosql', 'execute', '-e', ENV_ID, '--command', payload, '--json'],
    { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  )
  return JSON.parse(out)
}

/** 取出 tcb CLI 返回的文档数组（results 是二维数组） */
function extractDocs(res) {
  const groups = res?.data?.results
  if (!Array.isArray(groups)) return []
  const docs = []
  for (const group of groups) {
    if (Array.isArray(group)) docs.push(...group)
    else if (group) docs.push(group)
  }
  return docs
}

function findAll(collection) {
  const res = nosql(collection, 'COMMAND', { find: collection, limit: 100 })
  return extractDocs(res)
}

function insertOne(collection, doc) {
  return nosql(collection, 'INSERT', { insert: collection, documents: [doc] })
}

function updateOne(collection, filter, set) {
  return nosql(collection, 'UPDATE', {
    update: collection,
    updates: [{ q: filter, u: { $set: set }, multi: false }],
  })
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

function main() {
  const dryRun = process.argv.includes('--dry-run')

  console.log(`环境：${ENV_ID}`)
  if (dryRun) console.log('模式：dry-run（不写库）')
  console.log('')

  const existing = findAll(COLLECTION)
  console.log(`开屏图文表：已有 ${existing.length} 条`)

  const byTitle = new Map()
  for (const doc of existing) {
    const title = String(doc.title || '').trim()
    if (!title) continue
    byTitle.set(title, doc)
  }

  let created = 0
  let updated = 0

  console.log('')
  console.log('开屏图文种子数据')
  for (const s of SLIDES) {
    const hit = byTitle.get(s.title)
    const now = Date.now()

    if (!hit) {
      const doc = { ...s, created_at: now, updated_at: now }
      if (dryRun) {
        console.log(`  · ${s.title} → 新建`)
      } else {
        insertOne(COLLECTION, doc)
        console.log(`  ✓ ${s.title} → 新建`)
      }
      byTitle.set(s.title, doc)
      created++
      continue
    }

    // 已存在：更新业务字段；_id 保持不变
    const patch = {
      subtitle: s.subtitle,
      body: s.body || '',
      link: s.link,
      image_url: s.image_url,
      theme: s.theme,
      kind: s.kind,
      order: s.order,
      enabled: s.enabled,
      updated_at: now,
    }
    if (dryRun) {
      console.log(`  = ${s.title} → 已存在，更新字段`)
    } else {
      updateOne(COLLECTION, { _id: hit._id }, patch)
      console.log(`  = ${s.title} → 已存在，更新字段`)
    }
    updated++
  }

  console.log('')
  console.log(`新增 ${created} 条 · 更新 ${updated} 条 · 开屏图文合计 ${byTitle.size} 条`)
  console.log('')
  console.log('提示：图片地址留空时按配色主题用渐变兜底；后续可在 admin 后台「开屏图文」补图。')
  console.log('')
  console.log('完成')
}

main()
