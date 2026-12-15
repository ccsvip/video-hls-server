---
name: StreamForge
colors:
  ink: "#0b0f14"
  panel: "rgba(255,255,255,0.06)"
  line: "rgba(255,255,255,0.12)"
  text: "#f2ede4"
  muted: "#9aa7b4"
  accent: "#f5b942"
  accent-ink: "#1a1206"
  ok: "#3ddc97"
  danger: "#ff6b6b"
typography:
  display: "Georgia, 'Songti SC', serif"
  body: "-apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif"
  mono: "ui-monospace, 'SF Mono', Menlo, monospace"
radius: { card: 20px, control: 12px }
---

# StreamForge 设计规范

影院放映室气质：深墨底色、暖琥珀强调色、衬线大标题与等宽技术标签对照。
页面第一屏即工作台：左侧上传区，右侧播放器，下方视频库网格。
状态用颜色点 + 文字双编码（无障碍），所有交互元素有可见焦点环，
移动端单列堆叠、播放器 16:9 自适应。动效克制：卡片 hover 微抬升、状态呼吸点。
