/**
 * 修复 doctor 云函数结构：把误插入 ACTIONS 对象内部的函数体移到路由表之前
 */

const fs = require('fs')
const path = require('path')

const FILE = path.join(__dirname, '..', 'cloud', 'functions', 'doctor', 'index.js')
let src = fs.readFileSync(FILE, 'utf-8')

const ROUTE_START = '/** action 路由表 */\nconst ACTIONS = {'
const routeIdx = src.indexOf(ROUTE_START)
if (routeIdx === -1) {
  console.error('FAIL：找不到路由表')
  process.exit(1)
}

// 路由表内部混入了函数体：找出被污染的部分
const bodyStart = src.indexOf('/**\n * 开具护理方案', routeIdx)
if (bodyStart === -1) {
  console.error('FAIL：找不到污染的函数体')
  process.exit(1)
}

// 函数体结束位置 = exports.main 之前
const mainIdx = src.indexOf('exports.main = respond', bodyStart)
if (mainIdx === -1) {
  console.error('FAIL：找不到 exports.main')
  process.exit(1)
}

// 污染段 = [bodyStart, mainIdx)，其中包含函数体 + 残缺的路由表
const polluted = src.slice(bodyStart, mainIdx)

// 从污染段里提取出完整的函数体（到最后一个 } 为止），以及路由表条目
const fnBodyEnd = polluted.lastIndexOf('}\n')
const fnBlock = polluted.slice(0, fnBodyEnd + 2)

// 路由表条目（createCarePlan / listCarePlans / updateCarePlanStatus）
const entries = polluted
  .slice(fnBodyEnd + 2)
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l && l.endsWith(','))
  .map((l) => `  ${l}`)

// 组装新的路由表
const newRoute = `${ROUTE_START}\n  login,\n  register,\n  getMe,\n  getDashboard,\n  listPatients,\n  getPatientDetail,\n  listThreads,\n  getMessages,\n  replyMessage,\n  resolveThread,\n${entries.join('\n')}\n}\n\n`

// 新的完整文件：路由表前 + 函数体 + 路由表 + 后半段
const head = src.slice(0, routeIdx)
const tail = src.slice(mainIdx)

fs.writeFileSync(FILE, head + fnBlock + '\n' + newRoute + tail, 'utf-8')
console.log('ok：doctor 云函数结构已修正')
console.log('  路由条目：', entries.join(' '))
