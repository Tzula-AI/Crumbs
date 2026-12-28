const pictureWords = [
  'screenshot', 'screen shot', 'bildschirmfoto', "capture d'écran", 'captura de pantalla', 'captura de tela', 'captura de ecrã', 'schermata', 'istantanea',
  'schermafbeelding', 'schermopname van', 'skärmavbild', 'skärmbild', 'skærmbillede', 'skjermbilde', 'näyttökuva', 'zrzut ekranu', 'snímek obrazovky',
  'snímka obrazovky', 'képernyőfotó', 'képernyőkép', 'снимок экрана', 'знімок екрана', 'ekran resmi', 'ekran görüntüsü', 'ekran alıntısı', 'στιγμιότυπο',
  'צילום מסך', 'لقطة شاشة', 'ภาพถ่ายหน้าจอ', 'สกรีนช็อต', 'ảnh màn hình', 'ảnh chụp màn hình', 'cuplikan layar', 'tangkapan layar', 'captură de ecran',
  'snimka zaslona', 'スクリーンショット', '截屏', '屏幕快照', '屏幕截图', '截圖', '螢幕快照', '螢幕擷取畫面', '스크린샷', '화면 캡처'
]
const recordingWords = [
  'screen recording', 'bildschirmaufnahme', "enregistrement de l'écran", 'grabación de pantalla', 'registrazione schermo', 'gravação de tela',
  'gravação do ecrã', 'schermopname', 'skärminspelning', 'skærmoptagelse', 'skjermopptak', 'näytön tallenne', 'nagranie ekranu', 'запись экрана',
  'ekran kaydı', '画面収録', '画面録画', '录屏', '屏幕录制', '螢幕錄製', '화면 기록', '화면 녹화'
]
const stamp = String.raw`\D{0,24}(?:\d{4}[-_. ]?\d{2}[-_. ]?\d{2}(?!\d{3})|\(\d+\))`
const named = (words: readonly string[]) => new RegExp(`^(?:${words.map((word) => word.normalize('NFC')).join('|')})${stamp}`, 'u')
const pictureName = named(pictureWords)
const recordingName = named(recordingWords)

export const screenshotTitle = 'Screenshot'
export const screenRecordingTitle = 'Screen recording'

export type ScreenshotKind = 'picture' | 'recording'

export function kindOfScreenshotName(name: string): ScreenshotKind | null {
  const plain = name.normalize('NFC').toLowerCase().replaceAll('’', "'")
  if (pictureName.test(plain)) return 'picture'
  return recordingName.test(plain) ? 'recording' : null
}

export function titleFromFileName(name: string): string {
  const kind = kindOfScreenshotName(name)
  if (!kind) return name
  return kind === 'picture' ? screenshotTitle : screenRecordingTitle
}
