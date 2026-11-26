import type { FaceProps } from "./types";
import { InstrumentBank, type InstrumentProps } from "./flight-deck-assay-bank";

function Gauge({ spec, value, ink, warn, crit, muted, empty, ease }: InstrumentProps) {
  return <svg aria-hidden="true" viewBox="0 0 100 100" style={{ width: "100%", height: 0, flex: 1 }}>
    <rect x="31" y="9" width="14" height="76" rx="3" fill={muted ? spec.panel : spec.bg} stroke={spec.line} strokeWidth="2"/>
    {!empty && <g transform="translate(0 83)"><rect x="33" y="-72" width="10" height="72" fill={ink}
      style={{ transform: `scaleY(${value / 100})`, transformOrigin: "0 0", transition: ease ? `transform ${ease}` : "none" }}/></g>}
    <circle cx="38" cy="85" r="8" fill={empty ? spec.panel : ink} stroke={spec.line} strokeWidth="2"/>
    {Array.from({ length: 11 }, (_, i) => <path key={i} d={`M48 ${83 - i * 7.2}h${i % 5 ? 6 : 12}`} stroke={muted ? ink : spec.text}/>)}
    {[0, 50, 100].map(n => <text key={n} x="64" y={87 - n * .72} fontFamily="monospace" fontSize="13" fill={muted ? ink : spec.text}>{n}</text>)}
    {[warn, crit].map((n, i) => <path key={i} d={`M21 ${79 - n * .72}l7 4-7 4z`} fill={muted ? ink : i ? spec.crit : spec.warn}/>)}
  </svg>;
}

export function AssayBankFace(props: FaceProps) {
  return <InstrumentBank {...props} Gauge={Gauge}/>;
}

