#include "face_test_dev.h"
#include <algorithm>
#include <fstream>
#include <sstream>

static uint16_t rgb(unsigned n) {
  return ((n >> 8) & 0xf800) | ((n >> 5) & 0x7e0) | ((n >> 3) & 31);
}
static CydFaceInk palette(bool light, bool online) {
  const unsigned dark[] = {0x040a12,0x0a1a28,0x12344c,0x5f8aa8,0xbce2ff,0x36ff9a,0x40b4ff,0xffb347,0xff4d5e};
  const unsigned bone[] = {0xece7dc,0xdfd9cc,0xb9b2a3,0x7b7568,0x1c1b19,0x1f6f5c,0x2b4c7e,0xd9780a,0xc8281e};
  const auto a=light?bone:dark;
  return {rgb(a[0]),rgb(a[1]),rgb(a[2]),rgb(a[3]),rgb(a[4]),rgb(a[5]),rgb(a[6]),rgb(a[7]),rgb(a[8]),
          cydBlend565(96,rgb(a[2]),rgb(a[0])),online};
}
int main(int argc,char** argv) {
  std::ofstream html;
  if (argc==3 && !strcmp(argv[1],"--svg")) {
    html.open(argv[2]); if (!html) return 1;
    html<<"<!doctype html><body style='background:#181818;color:white'>";
  }
  std::ostringstream table;
  size_t peak=0;
  int cases=0;
  for (int land=0;land<2;++land) {
    int sw=land?320:240, sh=land?240:320;
    auto box=cydFaceBox(sw,sh);
    for (int n=0;n<=8;++n) {
      for (int i=0;i<n;++i) {
        auto g=signalPlanLayout(box,n,i);
        for (int v : {land,n,i,(int)g.cell.x,(int)g.cell.y,(int)g.cell.w,(int)g.cell.h,g.left,g.right,g.nameY,g.valueY,g.railY,g.detailY})
          table<<v<<" ";
        table<<g.rows<<"\n";
      }
      for (int light=0;light<2;++light) for (int mode=0;mode<9;++mode) {
        CydFaceFeed feeds[8]{};
        for (int i=0;i<n;++i) {
          auto& f=feeds[i];
          f.name=i%2?"OPENCODE GO":"ANTIGRAVITY 3P"; f.nW=mode==1?0:1+i%3;
          f.state=mode==1?CYD_STATE_WAITING:mode==2?CYD_STATE_STALE:mode==3?CYD_STATE_TRACKED:CYD_STATE_NONE;
          f.dial=f.nW && mode!=4?f.nW-1:-1; f.wa=70; f.ca=90; f.pd="";
          for (int j=0;j<f.nW;++j) {
            int p=mode==5?0:mode==6?100:mode==7?150:20+i*6+j*8;
            f.w[j]={j==0?"BAL":j==1?"5H":"W",p,(uint8_t)(p>=90?2:p>=70?1:0),60,j==0?"$9.60":"",mode==4};
          }
        }
        FaceTestDev d;
        auto ink=palette(light,mode!=8);
        cydFaceSignalPlan(d,box,feeds,n,ink);
        assert(!faceCheck(d,box,ink,"signal-plan"));
        int owner=-1;
        for (const auto& p:d.prims) {
          if (p.kind==FP_RECT && p.fg==ink.panel) ++owner;
          if (p.kind==FP_TEXT) assert(faceRectInside(signalPlanLayout(box,n,owner).cell,p.box));
        }
        if (n==8) peak=std::max(peak,d.prims.size());
        if (html.is_open()) html<<"<figure><figcaption>"<<n<<" feeds / scenario "<<mode<<"</figcaption>"<<faceSvg(d,sw,sh,ink.bg)<<"</figure>";
        ++cases;
      }
    }
  }
  if (argc==2 && !strcmp(argv[1],"--emit")) {printf("%s",table.str().c_str());return 0;}
  std::ifstream golden("firmware/tests/golden/face_signal_plan.txt");
  std::ostringstream saved; saved<<golden.rdbuf();
  assert(saved.str()==table.str() && peak<=250);
  printf("%d scenarios passed; peak %zu primitives at eight feeds\n",cases,peak);
}
