import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Size } from '@shared/capture'
import { zoomAt, type Camera } from '@/boards/geometry'
import { fitPicture } from './shapes'

const PAD = { x: 24, top: 12, bottom: 60 }

function kept(camera: Camera, picture: Size, room: Size): Camera {
  const along = (start: number, length: number, space: number, before: number, after: number) =>
    length <= space - before - after ? before + (space - before - after - length) / 2 : Math.min(before, Math.max(space - after - length, start))
  return {
    z: camera.z,
    x: along(camera.x, picture.width * camera.z, room.width, PAD.x, PAD.x),
    y: along(camera.y, picture.height * camera.z, room.height, PAD.top, PAD.bottom)
  }
}

export function useCamera(stage: RefObject<HTMLElement | null>, picture: Size) {
  const [room, setRoom] = useState<Size>({ width: 0, height: 0 })
  const [chosen, setChosen] = useState<Camera | null>(null)
  const camera = chosen ? kept(chosen, picture, room) : fitPicture(picture, room, PAD)
  const latest = useRef({ camera, room })
  latest.current = { camera, room }

  useLayoutEffect(() => {
    const node = stage.current!
    const measure = () => setRoom({ width: node.clientWidth, height: node.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [stage])

  const move = useCallback((step: (camera: Camera) => Camera) => {
    latest.current.camera = kept(step(latest.current.camera), picture, latest.current.room)
    setChosen(latest.current.camera)
  }, [picture])
  const zoomBy = useCallback((factor: number) => {
    const { width, height } = latest.current.room
    move(camera => zoomAt(camera, factor, width / 2, height / 2))
  }, [move])

  useEffect(() => {
    const node = stage.current!
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const { left, top } = node.getBoundingClientRect()
      if (event.ctrlKey || event.metaKey) move(camera => zoomAt(camera, Math.exp(-event.deltaY * 0.01), event.clientX - left, event.clientY - top))
      else move(camera => ({ ...camera, x: camera.x - event.deltaX, y: camera.y - event.deltaY }))
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [move, stage])

  return { camera, move, zoomBy, fit: useCallback(() => setChosen(null), []) }
}
