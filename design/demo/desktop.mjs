const COLUMNS = 10
const ROWS = 5
const FIRST_SHOWN = 14
const KEPT_FREE = [44, 45, 46, 49]
const TIMES = ['9.02.11 AM', '9.40.37 AM', '10.15.52 AM', '11.08.04 AM', '11.31.26 AM', '1.12.48 PM', '2.27.09 PM', '3.05.33 PM', '4.43.00 PM', '5.39.35 PM', '10.21.17 PM']

const nudge = (index, by) => Math.round(Math.sin(index * 12.9898) * by)

export function desktopMarkup(pictures) {
  const places = Array.from({ length: COLUMNS * ROWS }, (_, place) => place).filter((place) => !KEPT_FREE.includes(place))
  const files = places.map((index) => {
    const picture = pictures[(index * 5 + Math.floor(index / pictures.length)) % pictures.length]
    const column = index % COLUMNS
    const row = Math.floor(index / COLUMNS)
    const left = 1086 - column * 116 + nudge(index + 1, 17)
    const top = 42 + row * 104 + nudge(index + 40, 13)
    const delay = index < FIRST_SHOWN ? 0 : 0.15 + (index - FIRST_SHOWN) * 0.055
    const day = 28 - Math.floor(index / 3)
    return `<li${index < FIRST_SHOWN ? '' : ' class="is-new"'} style="left:${left}px;top:${top}px;animation-delay:${delay}s"><img src="${picture}" alt=""><span>Screenshot 2026-12-${String(day).padStart(2, '0')}<br>at ${TIMES[(index * 7) % TIMES.length]}</span></li>`
  })
  return `
    <div class="menu"><b>Finder</b><i>File</i><i>Edit</i><i>View</i><i>Go</i><i>Window</i><i>Help</i><time>Mon 28 Dec 17:39</time></div>
    <ul>${files.join('')}</ul>
    <div class="marquee"></div>
    <div class="carried"></div>`
}

export function marqueeOver(desktop, from, to) {
  const marquee = desktop.querySelector('.marquee')
  const [left, top] = [Math.min(from.x, to.x), Math.min(from.y, to.y)]
  const [right, bottom] = [Math.max(from.x, to.x), Math.max(from.y, to.y)]
  Object.assign(marquee.style, { display: 'block', left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` })
  for (const file of desktop.querySelectorAll('li')) {
    const { offsetLeft: x, offsetTop: y, offsetWidth: width, offsetHeight: height } = file
    file.classList.toggle('is-chosen', x < right && x + width > left && y < bottom && y + height > top)
  }
}

export function pickUp(desktop) {
  const chosen = [...desktop.querySelectorAll('.is-chosen')]
  const carried = desktop.querySelector('.carried')
  desktop.querySelector('.marquee').style.display = 'none'
  carried.innerHTML = `${chosen.slice(0, 5).map((file, index) => `<img src="${file.querySelector('img').src}" alt="" style="transform:translate(${index * 7}px, ${index * -6}px) rotate(${nudge(index + 3, 9)}deg)">`).join('')}<b>${chosen.length}</b>`
  carried.classList.add('is-held')
}
