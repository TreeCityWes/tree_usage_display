#pragma once

struct SignalPlanLayout {
  CydRect cell;
  int left, right, nameY, valueY, railY, detailY, rows;
};
static inline SignalPlanLayout signalPlanLayout(const CydRect& box, int n, int i) {
  const CydRect c = cydFaceCell(box, cydFaceGrid(box, n, 3), i);
  const int rail = c.y + 51;
  return {c, c.x + 7, c.x + c.w - 5, c.y + 2, c.y + 19, rail, rail + 6, (c.h - 57) / 16};
}

template <typename D>
void cydFaceSignalPlan(D& dev, const CydRect& box, const CydFaceFeed* feeds, int n, const CydFaceInk& ink) {
  if (n <= 0 || !feeds) return;
  if (n > 8) n = 8;
  dev.setTextDatum(CYD_TL_DATUM);
  for (int i = 0; i < n; ++i) {
    const auto g = signalPlanLayout(box,n,i);
    const auto& f = feeds[i];
    const auto* w = f.dial >= 0 && f.dial < f.nW && f.dial < 3 ? &f.w[f.dial] : nullptr;
    const bool muted = cydFaceMuted(f,ink);
    const auto wire = ink.linkUp ? ink.line : ink.dim;
    const auto code = muted ? ink.dim : ink.accent;
    const auto color = w ? cydFaceLevelInk(ink,w->lv,muted) : ink.dim;
    int width = g.right - g.left + 1;
    auto label = [&](const char* s,int x,int y,int font,uint16_t fg) {
      char fitted[48];
      cydFitText(s,g.right-x+1,[&](const char* t){return dev.textWidth(t,font);},fitted,sizeof fitted);
      if (*fitted) {dev.setTextColor(fg,ink.panel); dev.drawString(fitted,x,y,font);}
    };
    dev.fillRect(g.cell.x,g.cell.y,g.cell.w,g.cell.h,ink.panel);
    dev.drawFastVLine(g.left-4,g.nameY+6,g.railY-g.nameY-5,wire);
    dev.fillRect(g.left-5,g.nameY+5,3,3,code);
    label(f.name,g.left,g.nameY,2,cydFaceTextInk(ink));
    char value[16];
    if (w) cydPctText(value,sizeof value,w->pct);
    const char* lead = w ? value : f.nW ? "idle" : "WAITING";
    int font = w && dev.textWidth(lead,4)<=width ? 4 : 2;
    label(lead,g.left,g.valueY,font,color);
    int kx = g.left + dev.textWidth(lead,font)+4;
    if (w && dev.textWidth(w->k,2)<=g.right-kx+1) label(w->k,kx,g.valueY+5,2,code);
    dev.drawFastHLine(g.left-4,g.railY,width+4,wire);
    auto offset = [&](int pct){return (width-1)*cydFaceClampPct(pct)/100;};
    for (int p=0;p<=100;p+=25) dev.drawFastVLine(g.left+offset(p),g.railY-2,5,wire);
    if (w) {
      dev.drawFastVLine(g.left+offset(f.wa),g.railY-4,8,code);
      dev.drawFastVLine(g.left+offset(f.ca),g.railY-4,8,code);
      if (w->pct>0) {
        int end=offset(w->pct);
        dev.fillRect(g.left,g.railY-1,end+1,3,color);
        dev.fillRect(g.left+end-1,g.railY-2,3,5,color);
      }
    }
    int row=0;
    auto detail = [&](const char* s,uint16_t fg){if (*s && row<g.rows) label(s,g.left,g.detailY+16*row++,2,fg);};
    if (f.state==CYD_STATE_TRACKED || f.state==CYD_STATE_STALE) detail(cydStateWord(f.state),ink.dim);
    if (w && *cydFaceEta(f)) {
      char out[24];
      cydEtaFit(out,sizeof out,f.eta,width,[&](const char* t){return dev.textWidth(t,2);});
      detail(out,cydFaceEtaInk(ink,f));
    }
    if (w) {
      detail(*f.pd ? f.pd : w->disp,muted ? ink.dim : ink.text);
      if (!*cydFaceEta(f) && w->resetMin>=0 && strcmp(w->k,"BAL")) {cydDurShort(value,sizeof value,w->resetMin); detail(value,ink.dim);}
    }
    for (int j=0;j<f.nW && row<g.rows;++j) if (j!=f.dial) {
      const auto& other=f.w[j];
      cydPctText(value,sizeof value,other.pct);
      char line[28];
      snprintf(line,sizeof line,"%s  %s",other.k,other.idle ? "idle" : value);
      detail(line,cydFaceLevelInk(ink,other.lv,muted || other.idle));
    }
  }
}
