#!/usr/bin/env node
/**
 * 干预项目字典 + 审批流 全链路验证（需求 4/5/6/7 后端）
 *
 * 覆盖：
 *   1. listCategories 返回预置 4 类
 *   2. submitCategory 新建分类 → 对自己立即可见（pending）
 *   3. submitCustomItem 挂自定义分类 → 对自己立即可见（personal）
 *   4. 同分类同名重复提交被拒
 *   5. admin listApprovals 看到待审批分类 + 项目
 *   6. admin approveItem → 项目转 global/approved，关联分类一并通过
 *   7. admin rejectItem → 仅阻止全局生效，提交者本人仍可见
 *
 * 用法：node scripts/test-catalog-approval.js
 */
const automator = require('miniprogram-automator')
const path = require('path')
const fs = require('fs')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')
const CLOUD_ENV_ID = 'cloud1-d0gvqdxr91c6cf63c'

// 测试凭据：仅供测试云环境使用，可用环境变量覆盖（非生产密钥）
const TEST_PASSWORD = process.env.DRYEYE_TEST_PASSWORD || 'DryEye@2026'


let pass = 0
let fail = 0

function check(label, cond, extra = '') {
  if (cond) {
    pass++
    console.log(`  ✓ ${label}${extra ? ' — ' + extra : ''}`)
  } else {
    fail++
    console.log(`  ✗ ${label}${extra ? ' — ' + extra : ''}`)
  }
}

function readOpsKey() {
  try {
    const secrets = JSON.parse(fs.readFileSync(path.join(PROJECT_PATH, '.secrets', 'env.json'), 'utf8'))
    return secrets.OPS_KEY || ''
  } catch {
    return ''
  }
}

/** 临时手机号，避免与既有账号冲突 */
function tempPhone() {
  return `139${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
}

function callFn(mp, name, data) {
  return mp.evaluate(
    (envId, fnName, payload) => {
      wx.cloud.init({ env: envId })
      return new Promise((resolve) => {
        wx.cloud
          .callFunction({ name: fnName, data: payload })
          .then((res) => resolve({ ok: true, result: res.result }))
          .catch((err) => resolve({ ok: false, message: String(err && err.errMsg ? err.errMsg : err) }))
      })
    },
    CLOUD_ENV_ID,
    name,
    data,
  )
}

async function main() {
  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  try {
    console.log('\n准备：创建 admin 账号并登录')
    const opsKey = readOpsKey()
    const adminPhone = tempPhone()
    const created = await callFn(mp, 'ops', {
      action: 'createDoctor',
      opsKey,
      payload: { phone: adminPhone, password: TEST_PASSWORD, name: '审批测试Admin', role: 'admin' },
    })
    check('创建 admin 账号成功', created.result?.ok === true, created.result?.message)

    const loginRes = await callFn(mp, 'doctor', {
      action: 'login',
      payload: { phone: adminPhone, password: TEST_PASSWORD },
    })
    const adminToken = loginRes.result?.data?.token
    check('admin 登录拿到 token', !!adminToken)

    console.log('\n[1] 分类列表：预置 4 类')
    const catsRes = await callFn(mp, 'patient', { action: 'listCategories' })
    const cats = catsRes.result?.data?.categories || []
    check(
      '返回预置 4 类分类',
      cats.length >= 4 && ['drug', 'device', 'home', 'self'].every((k) => cats.some((c) => c.key === k)),
      `共 ${cats.length} 个`,
    )

    console.log('\n[2] 新增分类：对自己立即可见')
    const stamp = Date.now().toString().slice(-5)
    const catLabel = `测试分类${stamp}`
    const catRes = await callFn(mp, 'patient', {
      action: 'submitCategory',
      payload: { label: catLabel },
    })
    const newCatKey = catRes.result?.data?.key
    check('submitCategory 成功', catRes.result?.ok === true && !!newCatKey, catRes.result?.message)

    const catsRes2 = await callFn(mp, 'patient', { action: 'listCategories' })
    const cats2 = catsRes2.result?.data?.categories || []
    const foundCat = cats2.find((c) => c.key === newCatKey)
    check('新分类对自己可见且为 pending', !!foundCat && foundCat.status === 'pending' && foundCat.mine === true)

    console.log('\n[3] 新增自定义项目：对自己立即生效')
    const itemName = `测试项目${stamp}`
    const itemRes = await callFn(mp, 'patient', {
      action: 'submitCustomItem',
      payload: { name: itemName, category_key: newCatKey },
    })
    const newItemId = itemRes.result?.data?.id
    check('submitCustomItem 成功', itemRes.result?.ok === true && !!newItemId, itemRes.result?.message)

    const itemsRes = await callFn(mp, 'patient', { action: 'listItems' })
    const items = itemsRes.result?.data?.items || []
    const foundItem = items.find((i) => i.name === itemName)
    check(
      '新项目对自己可见（personal）',
      !!foundItem && foundItem.scope === 'personal' && foundItem.mine === true,
    )

    console.log('\n[4] 同名重复提交被拒')
    const dupRes = await callFn(mp, 'patient', {
      action: 'submitCustomItem',
      payload: { name: itemName, category_key: newCatKey },
    })
    check('重复提交被拒', dupRes.result?.ok === false, dupRes.result?.message)

    console.log('\n[5] Admin 待审批队列')
    const approvalsRes = await callFn(mp, 'doctor', {
      action: 'listApprovals',
      payload: {},
      token: adminToken,
    })
    const pendCats = approvalsRes.result?.data?.categories || []
    const pendItems = approvalsRes.result?.data?.items || []
    check(
      '待审批列表含新分类',
      pendCats.some((c) => c.key === newCatKey),
      `分类 ${pendCats.length} 项`,
    )
    check(
      '待审批列表含新项目',
      pendItems.some((i) => i.name === itemName),
      `项目 ${pendItems.length} 项`,
    )

    console.log('\n[6] 审批通过：项目及分类对所有用户生效')
    const approveRes = await callFn(mp, 'doctor', {
      action: 'approveItem',
      payload: { type: 'item', id: newItemId },
      token: adminToken,
    })
    check('approveItem 成功', approveRes.result?.ok === true, approveRes.result?.message)

    const itemsRes2 = await callFn(mp, 'patient', { action: 'listItems' })
    const items2 = itemsRes2.result?.data?.items || []
    const approvedItem = items2.find((i) => i.name === itemName)
    check(
      '项目转为 global/approved',
      !!approvedItem && approvedItem.scope === 'global' && approvedItem.status === 'approved',
    )

    const catsRes3 = await callFn(mp, 'patient', { action: 'listCategories' })
    const cats3 = catsRes3.result?.data?.categories || []
    const approvedCat = cats3.find((c) => c.key === newCatKey)
    check('关联分类一并通过', !!approvedCat && approvedCat.status === 'approved')

    console.log('\n[7] 审批驳回：提交者本人仍可用')
    const item2Name = `待驳回项目${stamp}`
    const item2Res = await callFn(mp, 'patient', {
      action: 'submitCustomItem',
      payload: { name: item2Name, category_key: newCatKey },
    })
    const item2Id = item2Res.result?.data?.id
    check('第二个项目提交成功', item2Res.result?.ok === true && !!item2Id)

    const rejectRes = await callFn(mp, 'doctor', {
      action: 'rejectItem',
      payload: { type: 'item', id: item2Id, reason: '命名不规范' },
      token: adminToken,
    })
    check('rejectItem 成功', rejectRes.result?.ok === true, rejectRes.result?.message)

    const itemsRes3 = await callFn(mp, 'patient', { action: 'listItems' })
    const items3 = itemsRes3.result?.data?.items || []
    const rejectedItem = items3.find((i) => i.name === item2Name)
    check(
      '驳回后本人仍可见（personal）',
      !!rejectedItem && rejectedItem.status === 'rejected' && rejectedItem.mine === true,
    )

    console.log('\n[8] 越权防护：患者不能调 admin action')
    const hackRes = await callFn(mp, 'doctor', {
      action: 'listApprovals',
      payload: {},
    })
    check('无 token 调 admin action 被拒', hackRes.result?.ok === false, hackRes.result?.message)
  } finally {
    await mp.close()
  }

  console.log('\n========================================')
  console.log(`通过 ${pass} / 失败 ${fail}`)
  console.log('========================================\n')
  process.exit(fail ? 1 : 0)
}

main().catch((err) => {
  console.error('测试失败:', err && err.message ? err.message : err)
  process.exit(1)
})
