const RIM = 9
const BEND = 26

export function GlassBend() {
  return (
    <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
      <filter id="glass-bend" x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
        <feFlood floodColor="#fff" result="body" />
        <feOffset in="body" dx={RIM} result="pastLeft" />
        <feOffset in="body" dx={-RIM} result="pastRight" />
        <feOffset in="body" dy={RIM} result="pastTop" />
        <feOffset in="body" dy={-RIM} result="pastBottom" />
        <feComposite in="pastLeft" in2="pastRight" operator="arithmetic" k2="-0.5" k3="0.5" k4="0.5" />
        <feColorMatrix values="0 0 0 1 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="acrossMap" />
        <feComposite in="pastTop" in2="pastBottom" operator="arithmetic" k2="-0.5" k3="0.5" k4="0.5" />
        <feColorMatrix values="0 0 0 0 0  0 0 0 1 0  0 0 0 0 0  0 0 0 0 1" />
        <feBlend in2="acrossMap" mode="screen" />
        <feGaussianBlur stdDeviation={RIM / 2} result="map" />
        <feDisplacementMap in="SourceGraphic" in2="map" scale={BEND} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  )
}
