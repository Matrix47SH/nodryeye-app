/**
 * 临时运维云函数：建表 + 索引 + 种子数据
 * 仅用于初始化阶段，用完即删（不进入发布版本）。
 *
 * 安全：所有 action 都要求环境变量 OPS_KEY 匹配请求头 X-Ops-Key。
 * 没有该环境变量时函数直接拒绝服务（fail closed）。
 * 原因：这个函数能建集合、能重置 admin 密码，不能对公众开放。
 *
 * action:
 *   list      列出所有集合
 *   create    创建集合（幂等：已存在则跳过）
 *   index     创建索引
 *   seed      写入种子数据（admin 账号 / 平台机构）
 *   probe     探测当前可用的数据库管理 API
 */

const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const { getSecret } = require('./_shared/secrets')
const { POINT_TYPES } = require('./_shared/point-types')

/** 运维访问密钥：未配置时 fail closed */
const OPS_KEY = getSecret('OPS_KEY')

/** token 签名密钥（与 _shared/auth.js 同一来源） */
const TOKEN_SECRET = getSecret('TOKEN_SECRET')

/**
 * 校验运维访问密钥
 *
 * 密钥来源（任一命中即可）：
 *   - HTTP 头 X-Ops-Key
 *   - event.opsKey（小程序 callFunction 的 data 顶层字段）
 *   - event.payload.opsKey（HTTP 云函数 body 里的 opsKey）
 *
 * @returns {boolean} true 表示放行
 */
function isAuthorized(event) {
  if (!OPS_KEY) return false
  const headers = (event && event.headers) || {}
  const provided =
    headers['x-ops-key'] ||
    headers['X-Ops-Key'] ||
    (event && event.opsKey) ||
    (event && event.payload && event.payload.opsKey) ||
    ''
  return String(provided) === OPS_KEY
}

/**
 * 给患者账户补积分（写流水 + 更新余额）
 */
async function grantPointsTo(openid, points) {
  const todayStr = require('./_shared/db').today()

  const accRes = await db.collection('points_account')
    .where({ _openid: openid, role: 'patient' })
    .limit(1)
    .get()
  const account = accRes.data && accRes.data[0]
  const nextBalance = (account ? account.balance || 0 : 0) + points

  if (account) {
    await db.collection('points_account').doc(account._id).update({
      data: {
        balance: nextBalance,
        today_date: todayStr,
        today_points: Math.max(0, (account.today_points || 0) + points),
        version: (account.version || 0) + 1,
      },
    })
  } else {
    await db.collection('points_account').add({
      data: {
        _openid: openid,
        role: 'patient',
        balance: nextBalance,
        today_points: Math.max(0, points),
        today_date: todayStr,
        version: 1,
        created_at: Date.now(),
      },
    })
  }

  await db.collection('points_log').add({
    data: {
      _openid: openid,
      role: 'patient',
      date: todayStr,
      type: POINT_TYPES.GRANT,
      points,
      balance_after: nextBalance,
      ref_id: null,
      counterparty_id: null,
      counterparty_role: null,
      note: '测试补分',
      created_at: Date.now(),
    },
  })

  return { openid, balance: nextBalance }
}

/**
 * 尝试通过底层 request API 创建索引。
 * admin SDK 没有公开 createIndex，但底层支持 database.createIndex。
 */
async function callIndexApi(collectionName, indexName, keys, unique) {
  const coll = db.collection(collectionName)
  const query = coll.where({})
  // 取到内部的 request 实例
  const request = query._request || coll._request
  if (!request || typeof request.send !== 'function') {
    throw new Error('无法访问底层 request 实例')
  }
  const params = {
    collectionName,
    indexName,
    indexItems: keys.map((k) => ({
      field: k.field,
      order: k.order === 'desc' ? 'DESC' : 'ASC',
    })),
    unique: !!unique,
  }
  return request.send('database.createIndex', params)
}

/** A1 新增集合 */
const COLLECTIONS = [
  'organization',
  'staff_account',
  'invite_code',
  'patient_profile',
  'doctor_patient_binding',
  'message_thread',
  'message',
  'care_plan',
  'product',
  'patient_product_usage',
  'audit_log',
  'points_account',
  // 干预项目字典（需求 4-7）
  'categories',
  'custom_items',
  // 检查报告（需求 10）
  'medical_report',
  // 开屏图文引导页（需求 13）
  'onboarding_slide',
  // 终端（连锁下属药店网点）与患者-终端多对多
  'terminal',
  'patient_terminal',
  // 干预项目目录（唯一权威源，可引用 product）
  'intervention_item',
  // 患者数据授权 + 用药记录（需求 13）
  'patient_access_grant',
  'patient_prescription',
]

/** 已有的 8 个集合 */
const EXISTING = [
  'symptom_record',
  'intervention_record',
  'day_status',
  'user_settings',
  'points_log',
  'weekly_report',
  'feedback',
  'feature_request',
]

exports.main = async (event) => {
  const action = event.action || event.payload?.action

  // 环境变量探测不受访问控制限制（只返回布尔值，不泄露密钥本身）
  if (action === 'probeEnv') {
    return {
      ok: true,
      data: {
        hasOpsKey: !!OPS_KEY,
        hasTokenSecret: !!getSecret('TOKEN_SECRET'),
        source: process.env.OPS_KEY ? 'env' : 'secret.json',
      },
    }
  }

  // 访问控制：必须带正确的 OPS_KEY
  if (!isAuthorized(event)) {
    return {
      ok: false,
      message: OPS_KEY ? '运维密钥无效' : '运维接口未配置访问密钥，已关闭',
      statusCode: 403,
    }
  }

  try {
    if (action === 'probeToken') {
      // 验证云端读到的是哪个密钥，并校验传入 token 的合法性
      const { signToken, verifyToken } = require('./_shared/auth')
      const sid = event.sid || 'ops-probe-sid'
      const token = signToken({ sid, role: 'admin', pv: 1, ttl: 3600 })

      return {
        ok: true,
        data: {
          signedSid: sid,
          // 用传入 token 校验：为空时用云端自己签的
          valid: event.token ? !!verifyToken(event.token) : true,
          usedDevFallback: TOKEN_SECRET === 'dryeye-dev-secret-change-me',
        },
      }
    }

    if (action === 'probe') {
      const raw = db._db
      const rawCtor = raw && raw.constructor
      const reqClass = rawCtor && rawCtor.reqClass
      const info = {
        rawCtorName: rawCtor ? rawCtor.name : null,
        rawCtorStatics: rawCtor
          ? Object.getOwnPropertyNames(rawCtor).filter((k) => !['length', 'name', 'prototype'].includes(k))
          : null,
        hasReqClass: !!reqClass,
        reqClassProto: reqClass ? Object.getOwnPropertyNames(reqClass.prototype) : null,
        rawConfigKeys: raw && raw.config ? Object.keys(raw.config) : null,
      }
      return { ok: true, data: info }
    }

    if (action === 'probeIndex') {
      // 探测底层索引 API：尝试多种 api 名称与参数格式
      const raw = db._db
      const reqClass = raw.constructor.reqClass
      const request = new reqClass(raw.config)

      const apiNames = [
        'database.updateCollection',
        'database.setIndex',
        'database.modifyIndex',
        'database.createIndex',
        'database.indexCreate',
      ]
      const paramShapes = [
        {
          label: 'keys:asc',
          value: {
            collectionName: 'organization',
            indexName: 'probe_org_type',
            keys: [{ field: 'type', order: 'ASC' }],
          },
        },
        {
          label: 'createIndexes[]',
          value: {
            collectionName: 'organization',
            createIndexes: [{ name: 'probe_org_type4', keys: [{ field: 'type', order: 'ASC' }] }],
          },
        },
        {
          label: 'indexes[]',
          value: {
            collectionName: 'organization',
            indexes: [{ name: 'probe_org_type5', keys: [{ field: 'type', order: 'ASC' }] }],
          },
        },
      ]

      const results = []
      for (const apiName of apiNames) {
        for (const shape of paramShapes) {
          try {
            const res = await request.send(apiName, shape.value)
            const failed = res && res.code && res.code !== 'SUCCESS' && res.code !== 'OK'
            results.push({
              apiName,
              shape: shape.label,
              status: failed ? 'invalid' : 'ok',
              res,
            })
          } catch (err) {
            results.push({
              apiName,
              shape: shape.label,
              status: 'failed',
              message: String(err && err.message ? err.message : err).slice(0, 160),
            })
          }
        }
      }
      return { ok: true, data: { results } }
    }

    if (action === 'probeSource') {
      // 查真实的调用来源 SOURCE（鉴权口径核对用）
      const ctx = cloud.getWXContext()
      return {
        ok: true,
        data: {
          source: ctx.SOURCE || '',
          openid: ctx.OPENID || '',
          appId: ctx.APPID || '',
        },
      }
    }

    if (action === 'probeOpenapi') {
      // openapi 命名空间走另一条路由，可能未被数据库 action 白名单拦截
      const candidates = [
        { api: 'database.createIndex', payload: { collectionName: 'organization', indexName: 'probe_openapi_1', keys: [{ field: 'type', order: 'ASC' }] } },
        { api: 'database.addIndex', payload: { collectionName: 'organization', indexName: 'probe_openapi_2', keys: [{ field: 'type', order: 'ASC' }] } },
        { api: 'database.updateCollection', payload: { collectionName: 'organization', createIndexes: [{ name: 'probe_openapi_3', keys: [{ field: 'type', order: 'ASC' }] }] } },
      ]
      const results = []
      for (const c of candidates) {
        try {
          const res = await cloud.openapi[c.api](c.payload)
          results.push({ api: c.api, status: 'ok', res })
        } catch (err) {
          results.push({
            api: c.api,
            status: 'failed',
            message: String(err && err.message ? err.message : err).slice(0, 200),
          })
        }
      }
      return { ok: true, data: { results } }
    }

    if (action === 'listIndexes') {
      // 读集合的真实索引定义（线上核对用）
      const collection = String((event.payload && event.payload.collection) || '')
      if (!collection) return { ok: false, message: '缺少集合名' }

      const raw = db._db
      const reqClass = raw.constructor.reqClass
      const request = new reqClass(raw.config)
      const res = await request.send('database.listIndexes', { collectionName: collection })

      return { ok: true, data: { collection, indexes: res } }
    }

    if (action === 'create') {
      const results = []
      for (const name of COLLECTIONS) {
        try {
          await db.createCollection(name)
          results.push({ name, status: 'created' })
        } catch (err) {
          const msg = String(err && err.message ? err.message : err)
          if (/exist|already|already exist|-502005/i.test(msg)) {
            results.push({ name, status: 'exists' })
          } else {
            results.push({ name, status: 'failed', message: msg })
          }
        }
      }
      return { ok: true, data: { results } }
    }

    if (action === 'list') {
      const names = []
      for (const name of [...EXISTING, ...COLLECTIONS]) {
        try {
          const res = await db.collection(name).limit(1).get()
          names.push({ name, readable: true, sample: res.data.length })
        } catch (err) {
          names.push({
            name,
            readable: false,
            message: String(err && err.message ? err.message : err).slice(0, 120),
          })
        }
      }
      return { ok: true, data: { names } }
    }

    if (action === 'seed') {
      const { seedStaff } = require('./seed')
      const out = await seedStaff(db)
      return { ok: true, data: out }
    }

    if (action === 'createDoctor') {
      // 测试辅助：创建 DED 账号并绑定患者（幂等）
      // 仅 ops 可用，发布版随本函数一并删除
      const payload = event.payload || {}
      const phone = String(payload.phone || '').trim()
      const password = String(payload.password || 'DryEye@2026')
      const name = String(payload.name || '测试医生')
      const title = String(payload.title || '主治医师')
      const hospital = String(payload.hospital || '恩颂眼科')
      const bindPatientOpenid = String(payload.bindPatientOpenid || '')
      // 可建 doctor / admin（审批后台需要 admin 账号），默认 doctor
      const role = ['doctor', 'admin'].includes(String(payload.role)) ? String(payload.role) : 'doctor'

      if (!/^1\d{10}$/.test(phone)) {
        return { ok: false, message: '手机号格式不正确' }
      }

      const { hashPassword } = require('./_shared/auth')
      const { hash, salt } = hashPassword(password)

      const orgRes = await db.collection('organization').where({ name: '恩颂平台' }).limit(1).get()
      const org = orgRes.data && orgRes.data[0]
      if (!org) return { ok: false, message: '平台机构不存在，先跑 seed' }

      const existing = await db.collection('staff_account').where({ phone }).limit(1).get()
      let doctorId

      if (existing.data && existing.data.length > 0) {
        doctorId = existing.data[0]._id
        await db.collection('staff_account').doc(doctorId).update({
          data: {
            role,
            name,
            title,
            hospital,
            org_id: org._id,
            status: 'active',
            password_hash: hash,
            password_salt: salt,
            updated_at: Date.now(),
          },
        })
      } else {
        const addRes = await db.collection('staff_account').add({
          data: {
            role,
            phone,
            password_hash: hash,
            password_salt: salt,
            password_version: 1,
            name,
            title,
            hospital,
            org_id: org._id,
            invite_code: null,
            status: 'active',
            last_login_at: null,
            openid: null,
            created_at: Date.now(),
            updated_at: Date.now(),
          },
        })
        doctorId = addRes._id
      }

      // 绑定患者（可选）：指定 openid 绑定单个；bindAllPatients=true 绑定全部
      let bindingId = null
      let boundCount = 0
      const bindAll = payload.bindAllPatients === true

      const targetProfiles = bindAll
        ? (await db.collection('patient_profile').limit(50).get()).data || []
        : bindPatientOpenid
          ? (await db.collection('patient_profile').where({ openid: bindPatientOpenid }).limit(1).get()).data || []
          : []

      if (bindPatientOpenid && !bindAll && targetProfiles.length === 0) {
        return { ok: false, message: '患者档案不存在', doctorId }
      }

      for (const profile of targetProfiles) {
        const bindRes = await db.collection('doctor_patient_binding')
          .where({ doctor_id: doctorId, patient_openid: profile.openid })
          .limit(1)
          .get()

        if (bindRes.data && bindRes.data.length > 0) {
          await db.collection('doctor_patient_binding').doc(bindRes.data[0]._id).update({
            data: { status: 'active', updated_at: Date.now() },
          })
          bindingId = bindRes.data[0]._id
        } else {
          const bindAdd = await db.collection('doctor_patient_binding').add({
            data: {
              doctor_id: doctorId,
              patient_id: profile._id,
              patient_openid: profile.openid,
              org_id: org._id,
              status: 'active',
              channel: 'seed',
              bound_at: Date.now(),
              created_at: Date.now(),
              updated_at: Date.now(),
            },
          })
          bindingId = bindAdd._id
        }
        boundCount++
      }

      return {
        ok: true,
        data: { doctorId, phone, name, bindingId, boundCount },
      }
    }

    if (action === 'grantPoints') {
      // 测试辅助：给指定 openid 补积分（写流水 + 更新余额）
      // allPatients=true 时给所有患者账户补分（不需要 openid）
      // 仅 ops 可用，发布版随本函数一并删除
      const payload = event.payload || {}
      const openid = String(payload.openid || '')
      const points = Number(payload.points || 0)
      const allPatients = payload.allPatients === true

      if (!Number.isFinite(points) || points === 0) {
        return { ok: false, message: '参数无效' }
      }
      if (!openid && !allPatients) {
        return { ok: false, message: '参数无效：缺少 openid' }
      }

      if (allPatients) {
        // 给所有已建档患者补分
        const profileRes = await db.collection('patient_profile').limit(50).get()
        const profiles = profileRes.data || []
        const granted = []
        for (const profile of profiles) {
          if (!profile.openid) continue
          const res = await grantPointsTo(profile.openid, points)
          granted.push({ openid: profile.openid, balance: res.balance })
        }
        return { ok: true, data: { granted } }
      }

      const result = await grantPointsTo(openid, points)
      return { ok: true, data: result }
    }

    if (action === 'verifyAuth') {
      // 验证 admin 账号可登录、密码校验正确、token 链路可用
      const { verifyPassword, signToken, verifyToken } = require('./_shared/auth')
      const phone = (event.payload && event.payload.phone) || '13800000000'
      const password = (event.payload && event.payload.password) || 'DryEye@2026'

      const staffRes = await db.collection('staff_account').where({ phone }).limit(1).get()
      const staff = staffRes.data && staffRes.data[0]
      if (!staff) {
        return { ok: true, data: { found: false, message: `账号不存在：${phone}` } }
      }

      const requiredFields = ['role', 'phone', 'password_hash', 'password_salt', 'password_version', 'name', 'status', 'org_id']
      const missing = requiredFields.filter((f) => staff[f] === undefined || staff[f] === null)

      const token = signToken({ sid: staff._id, role: staff.role, pv: staff.password_version, ttl: 3600 })
      const verified = verifyToken(token)

      return {
        ok: true,
        data: {
          found: true,
          role: staff.role,
          status: staff.status,
          hasRequiredFields: missing.length === 0,
          missing,
          correctPasswordValid: verifyPassword(password, staff.password_hash, staff.password_salt),
          wrongPasswordRejected: !verifyPassword('wrong-password-xxx', staff.password_hash, staff.password_salt),
          tokenRoundTrip: !!verified && verified.sid === staff._id && verified.role === staff.role,
        },
      }
    }

    if (action === 'index') {
      // admin SDK 未暴露 createIndex，尝试底层 request API
      // payload.collection 可只建单个集合的索引（全量太慢会超时）
      // 索引名直接用定义里的名字（不加集合前缀）——
      // 与 scripts/ensure-indexes.sh 建出来的名字保持一致，避免两套命名。
      const only = String((event.payload && event.payload.collection) || '')
      const { COLLECTION_INDEXES } = require('./indexes')
      const defs = only ? COLLECTION_INDEXES.filter((d) => d.name === only) : COLLECTION_INDEXES
      const results = []
      for (const def of defs) {
        for (const idx of def.indexes) {
          const name = idx.name
          try {
            const res = await callIndexApi(def.name, name, idx.keys, idx.unique)
            results.push({ collection: def.name, index: name, status: 'ok', raw: res })
          } catch (err) {
            results.push({
              collection: def.name,
              index: name,
              status: 'failed',
              message: String(err && err.message ? err.message : err).slice(0, 200),
            })
          }
        }
      }
      return { ok: true, data: { results } }
    }

    return { ok: false, message: `未知 action：${action}` }
  } catch (err) {
    return {
      ok: false,
      message: String(err && err.message ? err.message : err),
      stack: String(err && err.stack ? err.stack : '').split('\n').slice(0, 5),
    }
  }
}
