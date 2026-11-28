/**
 * 一次性脚本：给医生端 4 个主页面加底部导航
 */

const fs = require('fs')
const path = require('path')

const PAGES = [
  { page: 'home', active: 'home' },
  { page: 'patients', active: 'patients' },
  { page: 'threads', active: 'threads' },
  { page: 'profile', active: 'profile' },
]

let changed = 0

PAGES.forEach(({ page, active }) => {
  const file = path.join(__dirname, '..', 'src', 'packageDoctor', 'pages', page, 'index.tsx')
  let src = fs.readFileSync(file, 'utf-8')

  if (src.includes('DoctorNav')) {
    console.log(`skip  ${page}（已有导航）`)
    return
  }

  // 1. 引入组件
  const importAnchor = "import { useFontScaleClass } from '../../../utils/font-scale'"
  if (!src.includes(importAnchor)) {
    console.log(`FAIL  ${page}：找不到 import 锚点`)
    process.exitCode = 1
    return
  }
  src = src.replace(
    importAnchor,
    `${importAnchor}\nimport DoctorNav from '../../components/DoctorNav/index'`
  )

  // 2. 在页面根节点末尾插入导航（</View> 前最后一个）
  const tailIdx = src.lastIndexOf('  )\n}')
  if (tailIdx === -1) {
    console.log(`FAIL  ${page}：找不到页面结尾`)
    process.exitCode = 1
    return
  }
  src =
    src.slice(0, tailIdx) +
    `\n      <DoctorNav active='${active}' />\n` +
    src.slice(tailIdx)

  fs.writeFileSync(file, src, 'utf-8')
  console.log(`ok    ${page}`)
  changed += 1
})

console.log(`\n共改动 ${changed} 个文件`)
