// Hover preview of a social post: the official Instagram / Facebook embed, so no picture is stored and none expires.
const W = 330, H = 412

// The embed address of a post link, or null when it is not a post we can show.
export function previewSrc(link: string): string | null {
  const ig = /^https:\/\/www\.instagram\.com\/(?:[\w.]+\/)?(p|reel|tv)\/([\w-]+)/.exec(link)
  if (ig) return `https://www.instagram.com/${ig[1]}/${ig[2]}/embed/`
  if (!/^https:\/\/www\.facebook\.com\/./.test(link)) return null
  const video = /\/(reel|videos)\//.test(link)
  return `https://www.facebook.com/plugins/${video ? 'video' : 'post'}.php?href=${encodeURIComponent(link)}&show_text=false&width=${video ? 232 : 350}`
}

// Any element with data-prev="<post link>" shows its preview on hover or keyboard focus.
export function mountPreview() {
  let box: HTMLElement | null = null, on: Element | null = null, timer = 0
  const hide = () => { clearTimeout(timer); box?.remove(); box = on = null }
  const show = (el: HTMLElement, x: number, y: number) => {
    const src = previewSrc(el.dataset.prev || '')
    if (!src) return
    const kind = src.includes('instagram') ? (src.includes('/p/') ? 'ig' : 'ig reel') : src.includes('/video.php') ? 'fbv' : 'fb'
    const w = kind === 'fbv' || kind === 'ig reel' ? 232 : W
    box = document.createElement('div')
    box.className = `peek ${kind}`
    box.setAttribute('aria-hidden', 'true') // the row already has the caption and the link
    box.innerHTML = `<span>Loading the post…</span><iframe src="${src.replace(/&/g, '&amp;')}" scrolling="no" tabindex="-1" title="Post preview" sandbox="allow-scripts allow-same-origin" referrerpolicy="strict-origin"></iframe>`
    box.style.left = `${Math.max(12, x + 24 + w > innerWidth - 12 ? x - w - 24 : x + 24)}px`
    box.style.top = `${Math.max(12, Math.min(y - H / 2, innerHeight - H - 12))}px`
    const frame = box.querySelector('iframe') as HTMLIFrameElement, mine = box
    frame.onload = () => mine.classList.add('ready')
    document.body.append(box)
  }
  const enter = (e: Event) => {
    const el = (e.target as HTMLElement).closest?.<HTMLElement>('[data-prev]') ?? null
    if (el === on) return
    hide()
    if (!el) return
    on = el
    const r = el.getBoundingClientRect(), m = e as MouseEvent, mouse = e.type === 'mouseover'
    // A short wait, so moving the mouse across the list does not load every post.
    timer = window.setTimeout(() => show(el, mouse ? m.clientX : r.left + r.width / 2, mouse ? m.clientY : r.top), 250)
  }
  if (matchMedia('(hover:hover) and (pointer:fine)').matches) document.addEventListener('mouseover', enter)
  document.addEventListener('focusin', (e) => { if ((e.target as HTMLElement).matches(':focus-visible')) enter(e) })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide() })
  for (const ev of ['scroll', 'click', 'mouseleave', 'focusout']) document.addEventListener(ev, hide, { capture: ev === 'scroll', passive: true })
}
