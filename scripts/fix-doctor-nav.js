/**
 * 修正 DoctorNav 位置：必须在页面根 View 内部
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

  const navLine = `\n      <DoctorNav active='${active}' />\n`
  if (!src.includes(navLine)) {
    console.log(`skip  ${page}（未找到导航行）`)
    return
  }

  // 1. 移除错位的导航行
  src = src.replace(navLine, '\n')

  // 2. 找到根 View 的结束 </View>（页面 return 内最后一个）
  const tailIdx = src.lastIndexOf('  )\n}')
  if (tailIdx === -1) {
    console.log(`FAIL  ${page}：找不到页面结尾`)
    process.exitCode = 1
    return
  }
  const before = src.slice(0, tailIdx)

  // 3. 在最后一个 </View> 之前插入
  const viewEnd = before.lastIndexOf('    </View>')
  if (viewEnd === -1) {
    console.log(`FAIL  ${page}：找不到根 View 结束`)
    process.exitCode = 1
    return
  }

  src =
    before.slice(0, viewEnd) +
    `\n      <DoctorNav active='${active}' />\n` +
    before.slice(viewEnd) +
    src.slice(tailIdx)

  fs.writeFileSync(file, src, 'utf-8')
  console.log(`ok    ${page}`)
  changed += 1
})

console.log(`\n共修正 ${changed} 个文件`)
