/**
 * 星球护盾环绘制（Canvas 2d）
 *
 * 隐喻：泪膜 = 星球防护护盾。环分 5 段 = 5 个病因侧属性，
 * 段完整度 = 近 7 天该属性的「每日火力」均值；环心星球 = 护盾值。
 *
 * 为什么用 Canvas 而不是 CSS conic-gradient：
 *   小程序 WebView 对 conic-gradient 的兼容性不稳定（Android 低端机），
 *   Canvas 2d 的 arc 是全平台一致的。
 *
 * 属性色与 admin 属性徽章（web/css/app.css .attr-badge--*）保持同一套。
 */

export const SHIELD_COLORS: Record<string, string> = {
  inflammation: '#C0392B',
  tear_film: '#0E7490',
  symptom: '#B45309',
  nerve: '#6D28D9',
  eyelid: '#157F3D',
}

const TRACK_COLOR = '#E6EDEA'

/**
 * 环心星球配色（按护盾状态）
 *
 * 增厚提亮、受损降饱和成灰绿 —— 不用红色警报：恐吓式视觉会放大焦虑，
 * 也容易被读成「病情恶化」的医学判断，而护盾只是记录的可视化。
 */
const PLANET_COLORS: Record<string, string> = {
  thickening: '#0E7A5A',
  stable: '#0A5C44',
  damaged: '#4F625B',
  unknown: '#6F827B',
}

interface ShieldSegment {
  key: string
  pct: number
}

interface ShieldCenter {
  /** 护盾值 0-100；null = 数据不足显示「—」 */
  value: number | null
  /** 环心状态短词（护盾增厚 / 护盾稳固 / 星球转阴 / 待点亮） */
  label: string
  /** 护盾状态，决定星球配色与表情；缺省按 stable 画 */
  state?: string
}

/** 护盾状态词（首页「星球防护」卡与结算反馈共用同一套文案） */
export function shieldStateText(state: string, delta: number): string {
  if (state === 'thickening') return `护盾增厚${delta > 0 ? ` +${delta}` : ''}`
  if (state === 'stable') return '护盾稳固'
  if (state === 'damaged') return `星球转阴 ${delta}`
  return '记录还不够，先打卡点亮护盾'
}

/** 环心短词（受星球直径限制，4 字以内） */
export function shieldCenterText(state: string): string {
  if (state === 'thickening') return '护盾增厚'
  if (state === 'stable') return '护盾稳固'
  if (state === 'damaged') return '星球转阴'
  return '待点亮'
}

/**
 * 温和建议（受损不恐吓：只陈述记录 + 给一个自己可控的小动作）
 *
 * 合规边界：只说「记录显示…」，不说「治疗 / 改善了病情」；
 * 建议限于作息类，不点名具体药物或操作。
 */
export function shieldAdvice(state: string): string {
  if (state === 'thickening') return '记录显示症状在减轻，护盾在变厚。'
  if (state === 'stable') return '记录显示症状比较平稳，护盾稳住了。'
  if (state === 'damaged') return '记录显示症状有些反复，星球转阴 —— 要不要试试今天早点休息？'
  return '记录还不够，多打几次卡就能点亮护盾。'
}

/**
 * 护盾「注入」动效：段从 0 渐长到目标值，环心护盾值同步跳动
 *
 * 结算反馈的爽点在「看着护盾被填满」—— 用逐帧重绘模拟，
 * 不依赖 CSS 动画（Canvas 里没有 transition）。
 */
export function animateShieldRing(
  canvas: any,
  width: number,
  height: number,
  dpr: number,
  segments: ShieldSegment[],
  center: ShieldCenter,
  duration = 700
): void {
  if (!canvas) return
  const start = Date.now()
  const ease = (t: number) => 1 - Math.pow(1 - t, 3)
  const step = () => {
    const t = Math.min(1, (Date.now() - start) / duration)
    const k = ease(t)
    drawShieldRing(
      canvas,
      width,
      height,
      dpr,
      segments.map((s) => ({ key: s.key, pct: s.pct * k })),
      {
        value: center.value === null ? null : Math.round(center.value * k),
        label: center.label,
        state: center.state,
      }
    )
    if (t < 1) setTimeout(step, 24)
  }
  step()
}

export function drawShieldRing(
  canvas: any,
  width: number,
  height: number,
  dpr: number,
  segments: ShieldSegment[],
  center: ShieldCenter
): void {
  if (!canvas || width <= 0) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  canvas.width = width * dpr
  canvas.height = height * dpr
  ctx.scale(dpr, dpr)

  const cx = width / 2
  const cy = height / 2
  const radius = width * 0.34
  const lineWidth = width * 0.08

  drawSegments(ctx, cx, cy, radius, lineWidth, segments)
  drawPlanet(ctx, cx, cy, width, radius - lineWidth * 1.2, center)
}

/** 5 段弧：每段 72°，段间留 4° 缝；先画灰色轨道，再按完整度覆盖属性色 */
function drawSegments(
  ctx: any,
  cx: number,
  cy: number,
  radius: number,
  lineWidth: number,
  segments: ShieldSegment[]
): void {
  const segAngle = (Math.PI * 2) / 5
  const gap = (4 * Math.PI) / 180

  segments.slice(0, 5).forEach((seg, i) => {
    const start = -Math.PI / 2 + i * segAngle + gap / 2
    const end = start + segAngle - gap

    ctx.beginPath()
    ctx.arc(cx, cy, radius, start, end)
    ctx.strokeStyle = TRACK_COLOR
    ctx.lineWidth = lineWidth
    ctx.lineCap = 'butt'
    ctx.stroke()

    const pct = Math.max(0, Math.min(100, seg.pct)) / 100
    if (pct <= 0) return
    ctx.beginPath()
    ctx.arc(cx, cy, radius, start, start + (end - start) * pct)
    ctx.strokeStyle = SHIELD_COLORS[seg.key] || '#94A8A0'
    ctx.lineWidth = lineWidth
    ctx.stroke()
  })
}

/** 环心星球：底色（按状态）+ 表情 + 护盾值 */
function drawPlanet(
  ctx: any,
  cx: number,
  cy: number,
  w: number,
  planetRadius: number,
  center: ShieldCenter
): void {
  const state = center.state || 'stable'
  ctx.beginPath()
  ctx.arc(cx, cy, planetRadius, 0, Math.PI * 2)
  ctx.fillStyle = PLANET_COLORS[state] || PLANET_COLORS.stable
  ctx.fill()

  drawFace(ctx, cx, cy, w, state)
  drawCenterText(ctx, cx, cy, w, center)
}

/**
 * 极简表情：两点眼 + 一条口弧
 *
 * 增厚 → 明显微笑；稳固 → 浅弧；受损 / 待点亮 → 平直（无表情）。
 * 不画哭脸 —— 受损只是「这几天状态一般」，不是失败。
 */
function drawFace(ctx: any, cx: number, cy: number, w: number, state: string): void {
  const eyeY = cy - w * 0.105
  const eyeGap = w * 0.06
  const eyeRadius = w * 0.016

  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)'
  ctx.beginPath()
  ctx.arc(cx - eyeGap, eyeY, eyeRadius, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(cx + eyeGap, eyeY, eyeRadius, 0, Math.PI * 2)
  ctx.fill()

  const mouthY = cy - w * 0.058
  const mouthHalf = w * 0.035
  const depth = state === 'thickening' ? w * 0.05 : state === 'stable' ? w * 0.022 : 0

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)'
  ctx.lineWidth = w * 0.012
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(cx - mouthHalf, mouthY)
  ctx.quadraticCurveTo(cx, mouthY + depth, cx + mouthHalf, mouthY)
  ctx.stroke()
}

/** 环心文字：护盾值（大）+ 状态短词（小），都在星球下半部，给表情让位 */
function drawCenterText(ctx: any, cx: number, cy: number, w: number, center: ShieldCenter): void {
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 ${Math.round(w * 0.12)}px sans-serif`
  ctx.fillText(center.value === null ? '—' : String(center.value), cx, cy + w * 0.05)

  ctx.fillStyle = 'rgba(255, 255, 255, 0.82)'
  ctx.font = `${Math.round(w * 0.045)}px sans-serif`
  ctx.fillText(center.label, cx, cy + w * 0.16)
}
