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
const PLANET_COLOR = '#0A5C44'

interface ShieldSegment {
  key: string
  pct: number
}

interface ShieldCenter {
  /** 护盾值 0-100；null = 数据不足显示「—」 */
  value: number | null
  /** 环心状态短词（护盾增厚 / 稳固 / 受损） */
  label: string
}

/**
 * 画护盾环
 *
 * @param canvas Canvas 2d 节点（selector query 拿到的 node）
 * @param width CSS 宽
 * @param height CSS 高
 * @param dpr 设备像素比
 */
/**
 * 护盾状态词（与首页「星球防护」卡同一套文案）
 */
export function shieldStateText(state: string, delta: number): string {
  if (state === 'thickening') return `护盾增厚${delta > 0 ? ` +${delta}` : ''}`
  if (state === 'stable') return '护盾稳固'
  if (state === 'damaged') return `护盾受损 ${delta}`
  return '记录还不够，先打卡点亮护盾'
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

  // 5 段弧：每段 72°，段间留 4° 缝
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
    if (pct > 0) {
      ctx.beginPath()
      ctx.arc(cx, cy, radius, start, start + (end - start) * pct)
      ctx.strokeStyle = SHIELD_COLORS[seg.key] || '#94A8A0'
      ctx.lineWidth = lineWidth
      ctx.stroke()
    }
  })

  // 环心星球（品牌绿）
  ctx.beginPath()
  ctx.arc(cx, cy, radius - lineWidth * 1.2, 0, Math.PI * 2)
  ctx.fillStyle = PLANET_COLOR
  ctx.fill()

  // 环心文字：护盾值 / 数值 / 状态短词
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
  ctx.font = `500 ${Math.round(width * 0.055)}px sans-serif`
  ctx.fillText('护盾值', cx, cy - width * 0.09)

  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 ${Math.round(width * 0.13)}px sans-serif`
  ctx.fillText(center.value === null ? '—' : String(center.value), cx, cy + width * 0.012)

  ctx.fillStyle = 'rgba(255, 255, 255, 0.8)'
  ctx.font = `${Math.round(width * 0.05)}px sans-serif`
  ctx.fillText(center.label, cx, cy + width * 0.105)
}
