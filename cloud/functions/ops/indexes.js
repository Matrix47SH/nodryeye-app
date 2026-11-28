/**
 * 索引定义（与 src/utils/constants.ts 的 COLLECTIONS 保持同步）
 * 字段名、方向、唯一性必须与线上集合结构一致
 */

const COLLECTION_INDEXES = [
  {
    name: 'organization',
    indexes: [
      { name: 'type_status', keys: [{ field: 'type', order: 'asc' }, { field: 'status', order: 'asc' }] },
    ],
  },
  {
    name: 'staff_account',
    indexes: [
      { name: 'phone_unique', keys: [{ field: 'phone', order: 'asc' }], unique: true },
      {
        name: 'role_org_status',
        keys: [
          { field: 'role', order: 'asc' },
          { field: 'org_id', order: 'asc' },
          { field: 'status', order: 'asc' },
        ],
      },
    ],
  },
  {
    name: 'invite_code',
    indexes: [
      { name: 'code_unique', keys: [{ field: 'code', order: 'asc' }], unique: true },
      { name: 'org_status', keys: [{ field: 'org_id', order: 'asc' }, { field: 'status', order: 'asc' }] },
    ],
  },
  {
    name: 'patient_profile',
    indexes: [
      { name: 'openid_unique', keys: [{ field: 'openid', order: 'asc' }], unique: true },
      { name: 'user_code_unique', keys: [{ field: 'user_code', order: 'asc' }], unique: true },
      { name: 'org_id', keys: [{ field: 'org_id', order: 'asc' }] },
      { name: 'doctor_id', keys: [{ field: 'doctor_id', order: 'asc' }] },
    ],
  },
  {
    name: 'doctor_patient_binding',
    indexes: [
      {
        name: 'doctor_status',
        keys: [{ field: 'doctor_id', order: 'asc' }, { field: 'status', order: 'asc' }],
      },
      {
        name: 'patient_status',
        keys: [{ field: 'patient_id', order: 'asc' }, { field: 'status', order: 'asc' }],
      },
    ],
  },
  {
    name: 'message_thread',
    indexes: [
      {
        name: 'doctor_last',
        keys: [{ field: 'doctor_id', order: 'asc' }, { field: 'last_message_at', order: 'desc' }],
      },
      {
        name: 'patient_last',
        keys: [{ field: 'patient_id', order: 'asc' }, { field: 'last_message_at', order: 'desc' }],
      },
    ],
  },
  {
    name: 'message',
    indexes: [
      {
        name: 'thread_created',
        keys: [{ field: 'thread_id', order: 'asc' }, { field: 'created_at', order: 'asc' }],
      },
    ],
  },
  {
    name: 'care_plan',
    indexes: [
      {
        name: 'patient_status',
        keys: [{ field: 'patient_id', order: 'asc' }, { field: 'status', order: 'asc' }],
      },
      { name: 'doctor_id', keys: [{ field: 'doctor_id', order: 'asc' }] },
    ],
  },
  {
    name: 'product',
    indexes: [
      { name: 'org_status', keys: [{ field: 'org_id', order: 'asc' }, { field: 'status', order: 'asc' }] },
    ],
  },
  {
    name: 'patient_product_usage',
    indexes: [
      { name: 'org_status', keys: [{ field: 'org_id', order: 'asc' }, { field: 'status', order: 'asc' }] },
      { name: 'patient_id', keys: [{ field: 'patient_id', order: 'asc' }] },
      { name: 'next_purchase_date', keys: [{ field: 'next_purchase_date', order: 'asc' }] },
    ],
  },
  {
    name: 'audit_log',
    indexes: [
      {
        name: 'actor_created',
        keys: [{ field: 'actor_id', order: 'asc' }, { field: 'created_at', order: 'desc' }],
      },
    ],
  },
  {
    name: 'points_account',
    indexes: [
      { name: 'openid_unique', keys: [{ field: '_openid', order: 'asc' }], unique: true },
    ],
  },
  {
    // 积分明细：listLogs 按 where({_openid, role}) + orderBy(created_at) 查询，
    // 缺这个复合索引会全表扫描，getPoints 直接超时。
    name: 'points_log',
    indexes: [
      {
        name: 'openid_role_created',
        keys: [
          { field: '_openid', order: 'asc' },
          { field: 'role', order: 'asc' },
          { field: 'created_at', order: 'desc' },
        ],
      },
    ],
  },
  {
    // 以下三个记录表都按 _openid 查询 + 时间/日期排序，缺索引会全表扫描超时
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
    // 终端（连锁下属药店网点）：listTerminals 按 org_id / 区域筛选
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
    ],
  },
  {
    // 患者-终端多对多：getTerminalPatients / getMatchingGraph 双向查
    name: 'patient_terminal',
    indexes: [
      { name: 'patient_id', keys: [{ field: 'patient_id', order: 'asc' }] },
      { name: 'terminal_id', keys: [{ field: 'terminal_id', order: 'asc' }] },
    ],
  },
]

module.exports = { COLLECTION_INDEXES }
