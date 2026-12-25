import { cydFaceBox, cydFaceClampPct, cydFaceEta, cydFaceEtaInk, cydFaceLevelInk, cydFaceMuted, cydFaceTextInk, panelSize, type CydFacePreviewProps } from "@/lib/cyd-face";
import { signalPlanLayout } from "@/lib/cyd-faces/signal-plan-layout";
import { dialWindow, durShort, etaFit, feedStateWord, fitTft, pctText, rosterFeedIn, tftWidth, type TftFont } from "@/lib/roster-layout";

export function SignalPlanCydFace({ feeds: all, spec, offline, landscape }: CydFacePreviewProps) {
  const feeds = all.slice(0, 8);  // cydFaceSignalPlan draws at most eight
  const box = cydFaceBox(landscape);
  const size = panelSize(landscape);
  return <svg width={size.w} height={size.h} style={{position:"absolute", inset:0}}>
    {feeds.map((feed,i) => {
      const g = signalPlanLayout(box,feeds.length,i);
      const f = rosterFeedIn(feed);
      const dial = dialWindow(f.w);
      const w = f.w[dial];
      const muted = cydFaceMuted(feed,offline);
      const color = (j:number) => cydFaceLevelInk(spec,feed.w[j].lv,muted || f.w[j].idle);
      const lead = w ? pctText(w.pct,false,false) : f.w.length ? "idle" : "WAITING";
      const width = g.right-g.left+1;
      const font = w && tftWidth(lead,4)<=width ? 4 : 2;
      const kx = g.left+tftWidth(lead,font)+4;
      const wire = offline ? spec.dim : spec.line;
      const code = muted ? spec.dim : spec.accent;
      const offset = (p:number) => Math.trunc((width-1)*cydFaceClampPct(p)/100);
      const label = (s:string,x:number,y:number,font:TftFont,fill:string) => {
        const fitted = fitTft(s,g.right-x+1,font);
        return <text x={x} y={y+(font===4?20:13)} fill={fill} fontFamily="Arial,sans-serif" fontSize={font===4?19:12}
          textLength={tftWidth(fitted,font)} lengthAdjust="spacingAndGlyphs">{fitted}</text>;
      };
      const detail: [string,string][] = [];
      if (f.stale || f.ghost) { if (w || f.w.length) detail.push([feedStateWord(f),spec.dim]); }
      const eta = w ? cydFaceEta(feed) : "";
      if (eta) detail.push([etaFit(eta,width,(s) => tftWidth(s,2)),cydFaceEtaInk(spec,feed,offline)]);
      if (w && (f.pd || w.disp)) detail.push([f.pd || w.disp,muted ? spec.dim : spec.text]);
      if (w && !eta && w.resetMin>=0 && w.k!=="BAL") detail.push([durShort(w.resetMin),spec.dim]);
      f.w.forEach((v,j) => {if (j!==dial) detail.push([v.k+"  "+pctText(v.pct,v.idle,false),color(j)]);});
      const rect = (x:number,y:number,width:number,height:number,fill:string) => <rect {...{x,y,width,height,fill}}/>;
      return <g key={feed.id}>
        {rect(g.cell.x,g.cell.y,g.cell.w,g.cell.h,spec.panel)}
        {rect(g.left-4,g.nameY+6,1,g.railY-g.nameY-5,wire)}
        {rect(g.left-5,g.nameY+5,3,3,code)}
        {label(f.name,g.left,g.nameY,2,cydFaceTextInk(spec,offline))}
        {label(lead,g.left,g.valueY,font,w ? color(dial) : spec.dim)}
        {w && tftWidth(w.k,2)<=g.right-kx+1 && label(w.k,kx,g.valueY+5,2,code)}
        {rect(g.left-4,g.railY,width+4,1,wire)}
        {[0,25,50,75,100].map(p=><g key={p}>{rect(g.left+offset(p),g.railY-2,1,5,wire)}</g>)}
        {w && <>{[feed.wa??70,feed.ca??90].map((p,j)=><g key={j}>{rect(g.left+offset(p),g.railY-4,1,8,code)}</g>)}
          {w.pct>0 && <>{rect(g.left,g.railY-1,offset(w.pct)+1,3,color(dial))}
            {rect(g.left+offset(w.pct)-1,g.railY-2,3,5,color(dial))}</>}</>}
        {detail.slice(0,g.rows).map(([s,c],j)=><g key={j}>{label(s,g.left,g.detailY+16*j,2,c)}</g>)}
      </g>;
    })}
  </svg>;
}
