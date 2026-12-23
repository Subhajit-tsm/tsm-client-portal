// Pictures of social posts. The sync saves Meta's picture address with each post. When there is none, or it has stopped
// working, the official Instagram / Facebook embed is shown in the same box, loaded only when the box comes into view.

// The embed address of a post link, or null when it is not a post we can show.
export function previewSrc(link: string): string | null {
  const ig = /^https:\/\/www\.instagram\.com\/(?:[\w.]+\/)?(p|reel|tv)\/([\w-]+)/.exec(link)
  if (ig) return `https://www.instagram.com/${ig[1]}/${ig[2]}/embed/`
  if (!/^https:\/\/www\.facebook\.com\/./.test(link)) return null
  const video = /\/(reel|videos)\//.test(link)
  return `https://www.facebook.com/plugins/${video ? 'video' : 'post'}.php?href=${encodeURIComponent(link)}&show_text=false&width=${video ? 232 : 350}`
}

// Only Meta's own picture servers.
export const pictureSrc = (url: string | null | undefined): string | null => (url && /^https:\/\/[\w.-]+\.(cdninstagram\.com|fbcdn\.net)\//.test(url) ? url : null)

// Which part of the embed holds the picture: page width, box height and what to cut off the top, in its own pixels.
const PART = (src: string) => (src.includes('instagram') ? { w: 330, h: 413, top: 54 } : src.includes('/video.php') ? { w: 232, h: 412, top: 61 } : { w: 350, h: 438, top: 0 })

// Every <div class="pic" data-link="..."> without a working picture gets its embed. Called after each drawing of the page.
let watch: IntersectionObserver | null = null
export function mountPictures(root: ParentNode = document) {
  watch?.disconnect()
  const timers = new Map<Element, number>()
  watch = new IntersectionObserver((list) => {
    for (const e of list) {
      clearTimeout(timers.get(e.target))
      // A short wait: scrolling past, or drawing the page again, does not load anything.
      if (e.isIntersecting) timers.set(e.target, window.setTimeout(() => { watch?.unobserve(e.target); embed(e.target as HTMLElement) }, 250))
    }
  }, { rootMargin: '150px 0px' })
  for (const box of root.querySelectorAll<HTMLElement>('.pic[data-link]')) {
    const img = box.querySelector('img')
    if (!img) { watch.observe(box); continue }
    const failed = () => { img.remove(); watch?.observe(box) }
    if (img.complete && img.src && !img.naturalWidth) failed()
    else img.addEventListener('error', failed, { once: true })
  }
}
function embed(box: HTMLElement) {
  const src = previewSrc(box.dataset.link || '')
  if (!src || !box.isConnected || box.querySelector('iframe')) return
  const part = PART(src), f = document.createElement('iframe')
  f.src = src
  f.title = 'Picture of the post'
  f.tabIndex = -1
  f.setAttribute('aria-hidden', 'true') // the box already has the caption, the numbers and the link
  f.setAttribute('scrolling', 'no')
  f.setAttribute('sandbox', 'allow-scripts allow-same-origin')
  f.referrerPolicy = 'strict-origin'
  f.style.cssText = `width:${part.w}px;height:${part.h + part.top}px`
  const fit = () => { const k = box.clientWidth / part.w; f.style.transform = `translateY(${-part.top * k}px) scale(${k})` }
  fit()
  new ResizeObserver(fit).observe(box)
  f.onload = () => box.classList.add('ready')
  box.append(f)
}
