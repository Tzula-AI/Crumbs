const BAR = 2
const GAP = 1
const HEIGHT = 100

export function Waveform({ bars, progress }: { bars: readonly number[]; progress?: number }) {
  const played = progress === undefined ? bars.length : Math.round(progress * bars.length)
  return (
    <svg viewBox={`0 0 ${bars.length * (BAR + GAP) - GAP} ${HEIGHT}`} preserveAspectRatio="none" fill="currentColor" aria-hidden="true">
      {bars.map((level, index) => {
        const height = Math.max(8, level * HEIGHT)
        return <rect key={index} x={index * (BAR + GAP)} y={(HEIGHT - height) / 2} width={BAR} height={height} opacity={index < played ? 1 : 0.35} />
      })}
    </svg>
  )
}
