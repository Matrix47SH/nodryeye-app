#!/usr/bin/env python3
"""
重绘 TabBar 图标。

为什么要重绘：旧图标图案只占 81x81 画布中间一小块，四周大量留白，
真机 TabBar 图标栏约 44px，渲染出来只剩十几像素，视觉上「没有图标」。
本次让图案占满安全区（约 82% 画布），线宽加粗到真机可辨。

用法：python3 scripts/gen-tab-icons.py
输出：src/assets/tab-*.png  （81x81 RGBA，未选中灰 / 选中绿）
"""
from PIL import Image, ImageDraw
import os

SIZE = 81
# 图案安全区：8..73（约 82% 画布）
PAD = 8
STROKE = 6          # 线宽：真机 44px 显示约 3.3px，清晰可辨

GRAY = (97, 112, 108, 255)      # #61706C  未选中
GREEN = (10, 92, 68, 255)       # #0A5C44  选中

OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'assets')


def stroke(d, pts, color, w=STROKE):
    """画折线，端点/拐点用圆点补出圆线帽。"""
    d.line(pts, fill=color, width=w, joint='curve')
    r = w / 2
    for x, y in pts:
        d.ellipse([x - r, y - r, x + r, y + r], fill=color)


def icon_today(d, c):
    """日历：外框 + 顶栏 + 两个挂环 + 中心对勾"""
    stroke(d, [(14, 22), (14, 70), (67, 70), (67, 22), (14, 22)], c)   # 外框
    stroke(d, [(14, 38), (67, 38)], c)                                 # 顶栏分隔
    stroke(d, [(28, 12), (28, 28)], c)                                 # 左挂环
    stroke(d, [(53, 12), (53, 28)], c)                                 # 右挂环
    stroke(d, [(29, 55), (38, 63), (53, 46)], c)                       # 对勾


def icon_trend(d, c):
    """趋势：坐标轴 + 上升折线 + 端点"""
    stroke(d, [(14, 12), (14, 68), (70, 68)], c)                       # L 型坐标轴
    stroke(d, [(24, 56), (37, 41), (50, 49), (65, 24)], c)             # 折线
    for x, y in [(24, 56), (37, 41), (50, 49), (65, 24)]:
        d.ellipse([x - 5, y - 5, x + 5, y + 5], fill=c)                # 数据点


def icon_weekly(d, c):
    """周报：坐标轴 + 高低柱状"""
    stroke(d, [(14, 12), (14, 68), (70, 68)], c)
    for x, top in [(26, 48), (40, 30), (54, 54), (67, 22)]:
        stroke(d, [(x, 68), (x, top)], c)


def icon_consult(d, c):
    """专业咨询：对话气泡 + 尾巴 + 三个点"""
    stroke(d, [(13, 18), (68, 18), (68, 52), (40, 52), (26, 68),
               (26, 52), (13, 52), (13, 18)], c)                       # 气泡+尾巴
    for x in (28, 41, 54):
        d.ellipse([x - 4, 31, x + 4, 39], fill=c)                      # 三个点


def icon_mine(d, c):
    """我的：圆环头 + 连贯拱形肩（与其余图标的线条风格统一）"""
    d.ellipse([28, 11, 53, 36], outline=c, width=STROKE)               # 头（描边圆环）
    d.arc([14, 42, 67, 95], start=180, end=360, fill=c, width=STROKE)  # 肩（上半拱）
    for x in (14, 67):                                                 # 拱形端点补圆线帽
        d.ellipse([x - STROKE // 2, 65 - STROKE // 2,
                   x + STROKE // 2, 65 + STROKE // 2], fill=c)


ICONS = {
    'today': icon_today,
    'trend': icon_trend,
    'weekly': icon_weekly,
    'consult': icon_consult,
    'mine': icon_mine,
}


def render(name, draw_fn, color, suffix):
    img = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    draw_fn(d, color)
    path = os.path.join(OUT, f'tab-{name}{suffix}.png')
    img.save(path, 'PNG', optimize=True)
    return path


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, fn in ICONS.items():
        p1 = render(name, fn, GRAY, '')
        p2 = render(name, fn, GREEN, '-active')
        print(f'  ✓ {name}: {os.path.getsize(p1)}B / {os.path.getsize(p2)}B')
    print(f'\n输出目录：{os.path.abspath(OUT)}')


if __name__ == '__main__':
    main()
