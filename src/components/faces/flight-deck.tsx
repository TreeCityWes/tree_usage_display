import type { FaceProps } from "./types";
import { InstrumentBank, type InstrumentProps } from "./flight-deck-assay-bank";

const ticks = Array.from({ length: 21 }, (_, i) => <path key={i} transform={`rotate(${-112 + i * 11.2} 80 70)`} d={i % 5 ? "M80 10v5" : "M80 10v11"} strokeWidth={i % 5 ? 1.5 : 3}/>);
function Gauge({ spec, value, ink, warn, crit, muted, empty, ease }: InstrumentProps) {
  return <svg aria-hidden="true" viewBox="12 4 136 94" style={{ width: "100%", height: 0, flex: 1 }}>
    <path d="M23.44 92.85 A61 61 0 1 1 136.56 92.85" fill="none" stroke={spec.line} strokeWidth="3"/>
    <g stroke={muted ? ink : spec.text}>{ticks}</g>
    <circle cx="80" cy="70" r="57" pathLength="360" fill="none" transform={`rotate(${-202 + 2.24 * crit} 80 70)`}
      stroke={muted ? ink : spec.crit} strokeWidth="4" strokeDasharray={`${Math.max(0, 2.24 * (100 - crit))} 360`}/>
    <path transform={`rotate(${-112 + 2.24 * warn} 80 70)`} d="M77 5h6l-3 6z" fill={muted ? ink : spec.warn}/>
    {!empty && <g transform="translate(80 70)"><path d="M-3 2 L0 -53 L3 2Z" fill={ink}
      style={{ transform: `rotate(${-112 + value * 2.24}deg)`, transformOrigin: "0 0", transition: ease ? `transform ${ease}` : "none" }}/></g>}
    <circle cx="80" cy="70" r="5" fill={muted ? ink : spec.text}/>
  </svg>;
}

export function FlightDeckFace(props: FaceProps) {
  return <InstrumentBank {...props} Gauge={Gauge} flight/>;
}
