// Draws the ring pie: one ring per field, the first one outside. Slices glide from their last size, also after the page is drawn again.
export interface RingSlice { v: string; title: string; share: number; pc: number; color: string; strong: boolean; dim: boolean }
export interface Ring { id: string; field: string; press: boolean; slices: RingSlice[] }

const OUT = 152, HOLE = 54, GAP = 4, MID = 154
interface Shape { key: string; v: number[] } // [inner radius, outer radius, share, share, ...]
const last = new Map<string, Shape>() // where each ring stands now, by ring id
let frame = 0, timer = 0
const NS = 'http://www.w3.org/2000/svg'
const at = (a: number, r: number) => `${(MID + r * Math.cos(a)).toFixed(2)},${(MID + r * Math.sin(a)).toFixed(2)}`

export function drawRings(svg: SVGSVGElement, rings: Ring[]) {
  cancelAnimationFrame(frame); clearTimeout(timer)
  const w = (OUT - HOLE - (rings.length - 1) * GAP) / Math.max(1, rings.length)
  const jobs = rings.map((r, i) => {
    const outer = OUT - i * (w + GAP), to = [outer - w, outer, ...r.slices.map((s) => s.share)], key = r.slices.map((s) => s.v).join('|'), was = last.get(r.id)
    const from = was?.key === key ? was.v : [outer, outer, ...r.slices.map(() => 0)]
    const g = document.createElementNS(NS, 'g')
    const parts = r.slices.map((s) => {
      const p = document.createElementNS(NS, 'path'), t = document.createElementNS(NS, 'text')
      p.style.fill = s.color; p.dataset.ringv = `${r.field}|${s.v}`
      if (r.press) { p.dataset.ringf = r.field; p.dataset.v = s.v }
      if (s.dim) p.classList.add('dim')
      if (s.strong) t.classList.add('on')
      const name = document.createElementNS(NS, 'title'); name.textContent = s.title; p.append(name)
      g.append(p, t)
      return { p, t, pc: s.pc }
    })
    return { id: r.id, key, from, to, g, parts }
  })
  svg.replaceChildren(...jobs.map((j) => j.g))
  const paint = (q: number) => {
    for (const j of jobs) {
      const v = j.from.map((x, i) => x + (j.to[i] - x) * q), [r0, r1] = v
      last.set(j.id, { key: j.key, v })
      let a = -Math.PI / 2
      j.parts.forEach(({ p, t, pc }, i) => {
        const e = a + Math.min(v[i + 2], 0.9999) * 2 * Math.PI, m = (a + e) / 2, mr = (r0 + r1) / 2, big = e - a > Math.PI ? 1 : 0
        p.setAttribute('d', e - a < 0.002 || r1 - r0 < 0.5 ? '' : `M${at(a, r1)}A${r1},${r1} 0 ${big} 1 ${at(e, r1)}L${at(e, r0)}A${r0},${r0} 0 ${big} 0 ${at(a, r0)}z`)
        const room = (e - a) * mr > 34 && r1 - r0 > 27 // the list beside the pie always has the number
        t.textContent = room ? `${pc}%` : ''
        if (room) { t.setAttribute('x', String(MID + mr * Math.cos(m))); t.setAttribute('y', String(MID + 4.5 + mr * Math.sin(m))) }
        a = e
      })
    }
  }
  const end = () => { cancelAnimationFrame(frame); paint(1) }
  if (document.hidden || matchMedia('(prefers-reduced-motion:reduce)').matches || jobs.every((j) => j.from.every((x, i) => x === j.to[i]))) return end()
  const t0 = performance.now(), MS = 600
  const step = (now: number) => { const q = Math.min(1, Math.max(0, (now - t0) / MS)); paint(1 - (1 - q) ** 4); if (q < 1) frame = requestAnimationFrame(step) }
  paint(0); frame = requestAnimationFrame(step)
  timer = window.setTimeout(end, MS + 150) // a tab that goes to the background gets no frames
}
