const BAR = 2
const GAP = 1
const HEIGHT = 100
const FLAT = Array.from({ length: 72 }, () => 0.06)

export function Waveform({ bars, progress, className }: { bars: readonly number[]; progress?: number; className?: string }) {
  const shown = bars.length ? bars : FLAT
  const played = progress === undefined ? shown.length : Math.round(progress * shown.length)
  return <svg className={className} viewBox={`0 0 ${shown.length * (BAR + GAP) - GAP} ${HEIGHT}`} preserveAspectRatio="none" fill="currentColor" aria-hidden="true">
    {shown.map((level, index) => {
      const height = Math.max(2, level * HEIGHT)
      return <rect key={index} x={index * (BAR + GAP)} y={(HEIGHT - height) / 2} width={BAR} height={height} opacity={index < played ? 1 : 0.35} />
    })}
  </svg>
}
