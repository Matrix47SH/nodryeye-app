#!/usr/bin/env node
/**
 * trend 页记录编辑 UI 验证
 *
 * 覆盖：
 *   - 展开某天后，编辑按钮出现
 *   - 点击编辑 → 弹层打开，症状 chip 渲染
 *   - 选中态正确回填
 *   - 关闭弹层
 */
const automator = require('miniprogram-automator')
const path = require('path')

const CLI_PATH = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const PROJECT_PATH = path.resolve(__dirname, '..')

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

async function main() {
  const mp = await automator.launch({
    cliPath: CLI_PATH,
    projectPath: PROJECT_PATH,
    trustProject: true,
    timeout: 120000,
  })

  const errors = []
  mp.on('exception', (e) => errors.push(String(e && e.message ? e.message : e)))

  try {
    console.log('\ntrend 页加载')
    await mp.reLaunch('/pages/trend/index')
    await new Promise((r) => setTimeout(r, 3000))
    const page = await mp.currentPage()
    check('trend 路由可达', page?.path === 'pages/trend/index', page?.path)

    // 找有记录的行（可展开）
    const rows = await page.$$('.trend-row--expandable')
    check('存在可展开的记录行', rows.length > 0, `${rows.length} 行`)

    if (rows.length === 0) {
      console.log('\n无记录行，跳过编辑验证')
    } else {
      // 逐行展开，找到第一条带症状标签的记录（干预记录无症状，不能验证回填）
      let picked = null
      let pickedRow = -1

      for (let i = 0; i < rows.length; i++) {
        await rows[i].tap()
        await new Promise((r) => setTimeout(r, 700))

        const tags = await page.$$('.trend-symptom-tag')
        if (tags.length > 0) {
          picked = i
          pickedRow = i
          break
        }
        await rows[i].tap()
        await new Promise((r) => setTimeout(r, 300))
      }

      check('找到带症状的记录行', pickedRow >= 0, pickedRow >= 0 ? `第 ${pickedRow + 1} 行` : '未找到')

      if (pickedRow >= 0) {
        const editBtns = await page.$$('.trend-record-edit')
        check('展开后出现行内编辑按钮', editBtns.length > 0, `${editBtns.length} 个`)

        // 点第一条有症状的记录的编辑按钮
        const symptomTags = await page.$$('.trend-symptom-tag')
        const expectedCount = symptomTags.length > 0 ? 1 : 0

        if (editBtns.length > 0) {
          await editBtns[0].tap()
          await new Promise((r) => setTimeout(r, 800))

          console.log('\n编辑弹层')
          const sheet = await page.$('.re-sheet')
          check('编辑弹层打开', !!sheet)

          const title = await page.$('.re-title')
          const titleText = title ? await title.text() : ''
          check('弹层标题为「编辑记录」', titleText === '编辑记录', titleText)

          const chips = await page.$$('.re-chip')
          check('症状 chip 渲染 9 个', chips.length === 9, `${chips.length} 个`)

          const onChips = await page.$$('.re-chip--on')
          check('已选症状回填为选中态', onChips.length >= expectedCount, `${onChips.length} 个选中`)

          const sliders = await page.$$('.re-slider')
          check('选中症状与滑块数量一致', sliders.length === onChips.length, `${onChips.length} 选中 / ${sliders.length} 滑块`)

          const saveBtn = await page.$('.re-actions .btn-primary')
          check('保存按钮存在', !!saveBtn)

          const delBtn = await page.$('.re-actions .btn-ghost')
          check('删除按钮存在', !!delBtn)

          console.log('\n关闭弹层')
          const close = await page.$('.re-close')
          check('关闭按钮存在', !!close)
          if (close) {
            await close.tap()
            await new Promise((r) => setTimeout(r, 600))
            const sheetAfter = await page.$('.re-sheet')
            check('弹层已关闭', !sheetAfter)
          }
        }
      }
    }

    console.log('\n运行时异常')
    check('无未捕获异常', errors.length === 0, errors.join('; '))
  } finally {
    await mp.close()
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
  process.exit(fail > 0 ? 1 : 0)
}

main().catch((err) => {
  console.error('验证失败:', err && err.message ? err.message : err)
  process.exit(1)
})
