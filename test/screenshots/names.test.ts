import { expect, test } from 'vitest'
import { kindOfScreenshotName, titleFromFileName } from '@shared/screenshot-names'

test.each([
  'Screenshot 2026-12-28 at 4.43.00\u202fPM.png', 'Screen Shot 2019-03-02 at 10.11.12.png', 'Bildschirmfoto 2026-12-28 um 16.43.00.png',
  'Capture d’écran 2026-12-28 à 16.43.00.png', 'Capture d’écran 2026-12-28 à 16.43.00.png'.normalize('NFD'), 'Captura de pantalla 2026-12-28 a las 16.43.00.png',
  'Schermata 2026-12-28 alle 16.43.00.png', 'Schermafbeelding 2026-12-28 om 16.43.00.png', 'Skärmavbild 2026-12-28 kl. 16.43.00.png',
  'スクリーンショット 2026-12-28 16.43.00.png', '截屏2026-12-28 16.43.00.png', '스크린샷 2026-12-28 오후 4.43.00.png', 'Снимок экрана 2026-12-28 в 16.43.00.png',
  'Screenshot 2026-12-28 164300.png', 'Screenshot (12).png', 'Screenshot From 2026-12-28 16-43-00.png', 'Screenshot_20261228_164300.png'
])('%s is a screenshot', (name) => {
  expect(kindOfScreenshotName(name)).toBe('picture')
  expect(titleFromFileName(name)).toBe('Screenshot')
})

test.each(['Screen Recording 2026-12-28 at 4.43.00 PM.mov', 'Bildschirmaufnahme 2026-12-28 um 16.43.00.mov', '画面収録 2026-12-28 16.43.00.mov'])('%s is a recording', (name) => {
  expect(kindOfScreenshotName(name)).toBe('recording')
  expect(titleFromFileName(name)).toBe('Screen recording')
})

test.each(['Holiday 2026-12-28.png', 'IMG_2041.jpg', 'Screenshot ideas for the fair.png', 'My screenshot 2026-12-28.png', 'invoice (2).png'])('%s is left alone', (name) => {
  expect(kindOfScreenshotName(name)).toBeNull()
  expect(titleFromFileName(name)).toBe(name)
})
