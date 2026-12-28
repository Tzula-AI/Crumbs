import { describeComponent, svgSource } from '../../extension/src/page/describe'
import { partsAt, pictureAddress } from '../../extension/src/page/parts'
import { ScreenMap } from '../../extension/src/page/screen'
import { ScrollingPicture, scrollerAt } from '../../extension/src/page/scroll'

const at = (x: number, y: number) => partsAt({ x, y }, () => false)

Object.assign(window, {
  crumbs: {
    parts: (x: number, y: number) => at(x, y).map(({ element, kind, name, bounds }) => ({ id: element.id || element.localName, kind, name, bounds })),
    timeOf(x: number, y: number) {
      const started = performance.now()
      for (let turn = 0; turn < 50; turn++) at(x + (turn % 5), y)
      return (performance.now() - started) / 50
    },
    component: (selector: string) => describeComponent(document.querySelector(selector)!, 'Card', 'Perch'),
    svg: (selector: string) => svgSource(document.querySelector(selector)!),
    picture: (selector: string) => pictureAddress(document.querySelector(selector)!),
    ScreenMap, ScrollingPicture, scrollerAt
  }
})
