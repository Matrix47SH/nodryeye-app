/**
 * 索引定义（唯一权威源）
 *
 * 这个文件是所有索引定义的唯一来源：
 *   - scripts/ensure-indexes.sh 读它来建索引（线上）
 *   - scripts/verify-indexes.js 读它来核对线上状态
 *   - cloud/functions/ops/index.js 读它来走云函数建索引通道
 *
 * 改索引只改这里，不要在别处另写一份 —— 之前就是三处各写一份，
 * 结果 spec 字段顺序与线上建成的不一致，复合索引用不上查询前缀。
 *
 * 字段顺序规则（重要）：
 *   复合索引的字段顺序必须与查询条件顺序一致，否则前缀用不上，退化成扫描。
 *   典型：where({ patient_id }) + orderBy('created_at', 'desc')
 *         → 索引必须是 (patient_id, created_at)，不是 (created_at, patient_id)
 *   order: 'asc' = 1，'desc' = -1
 *
 * 索引名规则：全局唯一即可（同一集合内唯一），用「用途_字段」命名，
 *   不要加集合名前缀 —— 线上已有历史索引带前缀，避免重复建。
 */

const COLLECTION_INDEXES = [
  /* ---------- 患者记录类（_openid 前缀，缺索引会全表扫描超时） ---------- */
  {
    name: 'points_log',
    indexes: [
      {
        // listLogs: where({_openid, role}) + orderBy(created_at desc)
        name: 'openid_role_created',
        keys: [
          { field: '_openid', order: 'asc' },
          { field: 'role', order: 'asc' },
          { field: 'created_at', order: 'desc' },
        ],
      },
      {
        // 按日汇总积分：where({_openid, date})
        name: 'openid_date',
        keys: [
          { field: '_openid', order: 'asc' },
          { field: 'date', order: 'asc' },
        ],
      },
      {
        // 语音积分退款对账：where({_openid, type, ref_id})
        name: 'openid_type_ref',
        keys: [
          { field: '_openid', order: 'asc' },
          { field: 'type', order: 'asc' },
          { field: 'ref_id', order: 'asc' },
        ],
      },
      {
        // 医生收入对账：where({role, type, ref_id})
        name: 'role_type_ref',
        keys: [
          { field: 'role', order: 'asc' },
          { field: 'type', order: 'asc' },
          { field: 'ref_id', order: 'asc' },
        ],
      },
    ],
  },
  {
    name: 'day_status',
    indexes: [
      {
        name: 'openid_date',
        keys: [
          { field: '_openid', order: 'asc' },
          { field: 'date', order: 'asc' },
        ],
      },
    ],
  },
  {
    name: 'symptom_record',
    indexes: [
      {
        name: 'openid_created',
        keys: [
          { field: '_openid', order: 'asc' },
          { field: 'created_at', order: 'desc' },
        ],
      },
    ],
  },
  {
    name: 'intervention_record',
    indexes: [
      {
        name: 'openid_created',
        keys: [
          { field: '_openid', order: 'asc' },
          { field: 'created_at', order: 'desc' },
        ],
      },
    ],
  },
  {
    name: 'medical_report',
    indexes: [
      {
        // 报告列表：where({_openid}) + orderBy(created_at desc)
        name: 'openid_created',
        keys: [
          { field: '_openid', order: 'asc' },
          { field: 'created_at', order: 'desc' },
        ],
      },
    ],
  },

  /* ---------- 患者档案 ---------- */
  {
    name: 'patient_profile',
    indexes: [
      {
        // 建档查询：where({openid}) —— 字段是 openid，不是 _openid
        name: 'openid_unique',
        keys: [{ field: 'openid', order: 'asc' }],
        unique: true,
      },
      {
        // 绑定码查询：where({user_code})
        name: 'user_code_unique',
        keys: [{ field: 'user_code', order: 'asc' }],
        unique: true,
      },
      { name: 'org_id', keys: [{ field: 'org_id', order: 'asc' }] },
      { name: 'doctor_id', keys: [{ field: 'doctor_id', order: 'asc' }] },
    ],
  },

  /* ---------- 员工账号 ---------- */
  {
    name: 'staff_account',
    indexes: [
      {
        name: 'phone_unique',
        keys: [{ field: 'phone', order: 'asc' }],
        unique: true,
      },
      {
        name: 'role_org_status',
        keys: [
          { field: 'role', order: 'asc' },
          { field: 'org_id', order: 'asc' },
          { field: 'status', order: 'asc' },
        ],
      },
      {
        // 终端店员列表：where({role, terminal_id, status})
        name: 'role_terminal_status',
        keys: [
          { field: 'role', order: 'asc' },
          { field: 'terminal_id', order: 'asc' },
          { field: 'status', order: 'asc' },
        ],
      },
    ],
  },

  /* ---------- 机构 ---------- */
  {
    name: 'organization',
    indexes: [
      {
        name: 'type_status',
        keys: [
          { field: 'type', order: 'asc' },
          { field: 'status', order: 'asc' },
        ],
      },
    ],
  },

  /* ---------- 医患绑定 ---------- */
  {
    name: 'doctor_patient_binding',
    indexes: [
      {
        name: 'doctor_status',
        keys: [
          { field: 'doctor_id', order: 'asc' },
          { field: 'status', order: 'asc' },
        ],
      },
      {
        name: 'patient_status',
        keys: [
          { field: 'patient_id', order: 'asc' },
          { field: 'status', order: 'asc' },
        ],
      },
    ],
  },

  /* ---------- 会话 ---------- */
  {
    name: 'message_thread',
    indexes: [
      {
        name: 'doctor_last',
        keys: [
          { field: 'doctor_id', order: 'asc' },
          { field: 'last_message_at', order: 'desc' },
        ],
      },
      {
        name: 'patient_last',
        keys: [
          { field: 'patient_id', order: 'asc' },
          { field: 'last_message_at', order: 'desc' },
        ],
      },
      {
        // participants 模型：where({'participants.id': sid}) + orderBy(last_message_at desc)
        name: 'participants_id_last',
        keys: [
          { field: 'participants.id', order: 'asc' },
          { field: 'last_message_at', order: 'desc' },
        ],
      },
      {
        // 终端型会话唯一键：where({terminal_id, patient_id})
        name: 'terminal_patient',
        keys: [
          { field: 'terminal_id', order: 'asc' },
          { field: 'patient_id', order: 'asc' },
        ],
      },
    ],
  },
  {
    name: 'message',
    indexes: [
      {
        name: 'thread_created',
        keys: [
          { field: 'thread_id', order: 'asc' },
          { field: 'created_at', order: 'asc' },
        ],
      },
    ],
  },

  /* ---------- 护理方案 ---------- */
  {
    name: 'care_plan',
    indexes: [
      {
        name: 'patient_status',
        keys: [
          { field: 'patient_id', order: 'asc' },
          { field: 'status', order: 'asc' },
        ],
      },
      { name: 'doctor_id', keys: [{ field: 'doctor_id', order: 'asc' }] },
      {
        // 方案历史：where({patient_id}) + orderBy(start_date desc)
        name: 'patient_start',
        keys: [
          { field: 'patient_id', order: 'asc' },
          { field: 'start_date', order: 'desc' },
        ],
      },
    ],
  },

  /* ---------- 产品 / 复购 ---------- */
  {
    name: 'product',
    indexes: [
      {
        // 产品已不隶属机构，筛选只按 status / category
        name: 'status',
        keys: [{ field: 'status', order: 'asc' }],
      },
    ],
  },
  {
    name: 'patient_product_usage',
    indexes: [
      {
        name: 'org_status',
        keys: [
          { field: 'org_id', order: 'asc' },
          { field: 'status', order: 'asc' },
        ],
      },
      { name: 'patient_id', keys: [{ field: 'patient_id', order: 'asc' }] },
      {
        // 临期复购：where({...base, next_purchase_date: 区间})
        name: 'next_purchase_date',
        keys: [{ field: 'next_purchase_date', order: 'asc' }],
      },
      {
        // 打卡写入的幂等键：patient_id + product_id + start_date
        name: 'patient_product_date',
        keys: [
          { field: 'patient_id', order: 'asc' },
          { field: 'product_id', order: 'asc' },
          { field: 'start_date', order: 'asc' },
        ],
      },
    ],
  },

  /* ---------- 审计 / 积分账户 ---------- */
  {
    name: 'audit_log',
    indexes: [
      {
        name: 'actor_created',
        keys: [
          { field: 'actor_id', order: 'asc' },
          { field: 'created_at', order: 'desc' },
        ],
      },
    ],
  },
  {
    name: 'points_account',
    indexes: [
      {
        // 积分账户读写：where({_openid, role})
        name: 'openid_role',
        keys: [
          { field: '_openid', order: 'asc' },
          { field: 'role', order: 'asc' },
        ],
      },
    ],
  },

  /* ---------- 干预目录 ---------- */
  {
    name: 'categories',
    indexes: [
      {
        name: 'key_unique',
        keys: [{ field: 'key', order: 'asc' }],
        unique: true,
      },
      {
        name: 'status_created',
        keys: [
          { field: 'status', order: 'asc' },
          { field: 'created_at', order: 'asc' },
        ],
      },
    ],
  },
  {
    name: 'custom_items',
    indexes: [
      {
        name: 'status_created',
        keys: [
          { field: 'status', order: 'asc' },
          { field: 'created_at', order: 'asc' },
        ],
      },
      {
        name: 'creator_status',
        keys: [
          { field: 'created_by', order: 'asc' },
          { field: 'status', order: 'asc' },
        ],
      },
      {
        // 同分类同名去重：where({name, category_key})
        name: 'name_category',
        keys: [
          { field: 'name', order: 'asc' },
          { field: 'category_key', order: 'asc' },
        ],
      },
    ],
  },
  {
    name: 'intervention_item',
    indexes: [
      {
        // 同分类同名去重：where({name, category_key})
        name: 'name_category',
        keys: [
          { field: 'name', order: 'asc' },
          { field: 'category_key', order: 'asc' },
        ],
      },
      {
        // 审批列表：where({source, status}) —— source 在前，与查询顺序一致
        name: 'status_source',
        keys: [
          { field: 'source', order: 'asc' },
          { field: 'status', order: 'asc' },
        ],
      },
      {
        // 商品映射回查：where({product_id})
        name: 'product_id',
        keys: [{ field: 'product_id', order: 'asc' }],
      },
    ],
  },

  /* ---------- 终端（连锁下属药店网点） ---------- */
  {
    name: 'terminal',
    indexes: [
      { name: 'org_id', keys: [{ field: 'org_id', order: 'asc' }] },
      {
        name: 'province_city',
        keys: [
          { field: 'province', order: 'asc' },
          { field: 'city', order: 'asc' },
        ],
      },
      {
        // 扫码绑定：where({qr_token})
        name: 'qr_token',
        keys: [{ field: 'qr_token', order: 'asc' }],
      },
      {
        // 终端列表：where({org_id}) + orderBy(created_at desc)
        name: 'org_created',
        keys: [
          { field: 'org_id', order: 'asc' },
          { field: 'created_at', order: 'desc' },
        ],
      },
    ],
  },
  {
    name: 'patient_terminal',
    indexes: [
      { name: 'patient_id', keys: [{ field: 'patient_id', order: 'asc' }] },
      { name: 'terminal_id', keys: [{ field: 'terminal_id', order: 'asc' }] },
      {
        // 绑定唯一键：where({patient_id, terminal_id})
        name: 'patient_terminal',
        keys: [
          { field: 'patient_id', order: 'asc' },
          { field: 'terminal_id', order: 'asc' },
        ],
      },
    ],
  },

  /* ---------- 授权 / 用药记录 ---------- */
  {
    name: 'patient_access_grant',
    indexes: [
      {
        name: 'patient_status',
        keys: [
          { field: 'patient_id', order: 'asc' },
          { field: 'status', order: 'asc' },
        ],
      },
      {
        name: 'applicant_status',
        keys: [
          { field: 'applicant_id', order: 'asc' },
          { field: 'status', order: 'asc' },
        ],
      },
      {
        // 到期清理：where({expires_at})
        name: 'expires_at',
        keys: [{ field: 'expires_at', order: 'asc' }],
      },
      {
        // 患者授权列表：where({patient_id}) + orderBy(requested_at desc)
        name: 'patient_requested',
        keys: [
          { field: 'patient_id', order: 'asc' },
          { field: 'requested_at', order: 'desc' },
        ],
      },
    ],
  },
  {
    name: 'patient_prescription',
    indexes: [
      {
        // 用药记录列表：where({patient_id}) + orderBy(created_at desc)
        name: 'patient_created',
        keys: [
          { field: 'patient_id', order: 'asc' },
          { field: 'created_at', order: 'desc' },
        ],
      },
    ],
  },

  /* ---------- 开屏引导 ---------- */
  {
    name: 'onboarding_slide',
    indexes: [
      {
        name: 'enabled_order',
        keys: [
          { field: 'enabled', order: 'asc' },
          { field: 'order', order: 'asc' },
        ],
      },
    ],
  },

  /* ---------- 终端上报（门店服务留痕） ---------- */
  {
    name: 'terminal_report',
    indexes: [
      {
        // 终端列表：where({terminal_id}) + orderBy(created_at desc)
        name: 'terminal_created',
        keys: [
          { field: 'terminal_id', order: 'asc' },
          { field: 'created_at', order: 'desc' },
        ],
      },
      {
        // 患者列表：where({patient_id}) + orderBy(created_at desc)
        name: 'patient_created',
        keys: [
          { field: 'patient_id', order: 'asc' },
          { field: 'created_at', order: 'desc' },
        ],
      },
    ],
  },
  /* ---------- 图文收藏（患者内驱沉淀） ---------- */
  {
    name: 'slide_favorite',
    indexes: [
      {
        // 我的收藏列表：where({_openid}) + orderBy(created_at desc)
        name: 'openid_created',
        keys: [
          { field: '_openid', order: 'asc' },
          { field: 'created_at', order: 'desc' },
        ],
      },
    ],
  },

  /* ---------- 网页端分片上传（临时分片，合并后即删） ---------- */
  {
    name: 'upload_chunk',
    indexes: [
      {
        // 过期清理：where({created_at: _.lt(过期线)})
        name: 'created_at',
        keys: [{ field: 'created_at', order: 'asc' }],
      },
      {
        // 合并取分片：where({upload_id, kind})
        name: 'upload_id',
        keys: [{ field: 'upload_id', order: 'asc' }],
      },
    ],
  },
]

module.exports = { COLLECTION_INDEXES }
