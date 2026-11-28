import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SignalPlanCydFace } from "@/components/cyd-faces/signal-plan";
import { cydFaceBox } from "@/lib/cyd-face";
import { signalPlanLayout } from "@/lib/cyd-faces/signal-plan-layout";
import { findThemePreset, THEME_ROLES } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";

const names = ["ANTIGRAVITY 3P","OPENCODE GO"];
const fixture = Array.from({length:8},(_,i):DeviceFeed => ({
  id:String(i),n:names[i%2],u:"%",p:0,lv:"ok",g:0,
  w:Array.from({length:1+i%3},(_,j)=>({k:["BAL","5H","W"][j],p:20+i*6+j*8,u:0,l:100,lv:"ok",r:60,d:j===0?"$9.60":""})),
}));

describe("Signal Plan panel",()=>{
  it("uses the firmware layout at every density",()=>{
    const lines:string[]=[];
    for (const land of [0,1]) for (let n=1;n<=fixture.length;n++) for (let i=0;i<n;i++) {
      const g=signalPlanLayout(cydFaceBox(!!land),n,i);
      lines.push([land,n,i,g.cell.x,g.cell.y,g.cell.w,g.cell.h,g.left,g.right,g.nameY,g.valueY,g.railY,g.detailY,g.rows].join(" "));
    }
    expect(lines.join("\n")+"\n").toBe(readFileSync("firmware/tests/golden/face_signal_plan.txt","utf8").replaceAll("\r\n","\n"));
  });
  for (const landscape of [false,true]) for (let n=0;n<=8;n++) it(`renders ${n} feeds landscape=${landscape}`,()=>{
    for (const theme of ["phosphor","meridian-bone"]) {
      const spec=findThemePreset(theme)!;
      const feeds=fixture.slice(0,n);
      const html=renderToStaticMarkup(createElement(SignalPlanCydFace,{feeds,spec,landscape,offline:false}));
      expect(html).not.toMatch(/NaN|undefined|Infinity/);
      const roles=THEME_ROLES.map(k=>spec[k]);
      for(const [,color] of html.matchAll(/fill="([^"]+)"/g)) expect(roles).toContain(color);
    }
  });

  // The data rules, one feed each: waiting, stale, tracked, every window idle, over 100 %, one idle window.
  const win=(k:string,p:number,extra:Partial<DeviceFeed["w"][number]>={}):DeviceFeed["w"][number]=>
    ({k,p,u:p,l:100,lv:p>=90?"crit":p>=70?"warn":"ok",r:60,...extra});
  const feed=(id:string,w:DeviceFeed["w"],extra:Partial<DeviceFeed>={}):DeviceFeed=>
    ({id,n:id.toUpperCase(),u:"%",p:0,lv:"ok",g:0,wa:70,ca:90,w,...extra});
  const states:DeviceFeed[]=[
    feed("waits",[]),
    feed("aged",[win("5H",55),win("W",10)],{st:1}),
    feed("ghost",[win("W",95)],{g:1}),
    feed("quiet",[win("5H",0,{i:1}),win("W",0,{i:1})]),
    feed("over",[win("BAL",150,{d:"$9.60"})],{pd:"$9.60"}),
    feed("mixed",[win("5H",0,{i:1}),win("W",72)]),
  ];
  const texts=(html:string)=>[...html.matchAll(/<text[^>]*fill="([^"]+)"[^>]*>([^<]*)<\/text>/g)].map(([,fill,text])=>({fill,text}));
  const inkOf=(html:string,text:string)=>texts(html).filter(t=>t.text===text).map(t=>t.fill);

  for (const landscape of [false,true]) it(`draws each feed state landscape=${landscape}`,()=>{
    const spec=findThemePreset("phosphor")!;
    // One feed a page: the single cell has rows for every detail line.
    const html=states.map(f=>renderToStaticMarkup(createElement(SignalPlanCydFace,{feeds:[f],spec,landscape,offline:false}))).join("");
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
    // Waiting: the word in dim, no percent, no rail fill. All idle: `idle` in dim and each window listed idle.
    expect(inkOf(html,"WAITING")).toEqual([spec.dim]);
    expect(inkOf(html,"idle")).toEqual([spec.dim]);
    expect(inkOf(html,"5H  idle")).toEqual([spec.dim,spec.dim]);
    expect(inkOf(html,"W  idle")).toEqual([spec.dim]);
    // Stale and tracked: the state word, and the lead percent in dim, never a level colour.
    expect(inkOf(html,"STALE")).toEqual([spec.dim]);
    expect(inkOf(html,"TRACKED")).toEqual([spec.dim]);
    expect(inkOf(html,"55%")).toEqual([spec.dim]);
    expect(inkOf(html,"95%")).toEqual([spec.dim]);
    // Over 100 %: the real number in crit; the rail's fill stops at the rail's end.
    expect(inkOf(html,"150%")).toEqual([spec.crit]);
    const g=signalPlanLayout(cydFaceBox(landscape),1,0);
    const rects=[...html.matchAll(/<rect x="(\d+)" y="\d+" width="(\d+)" height="\d+" fill="[^"]+">/g)];
    expect(rects.length).toBeGreaterThan(states.length*8);
    for (const [,x,w] of rects) {
      expect(Number(x)).toBeGreaterThanOrEqual(g.cell.x);
      expect(Number(x)+Number(w)).toBeLessThanOrEqual(g.cell.x+g.cell.w);
    }
    // An idle window never leads: the live one does.
    expect(inkOf(html,"72%")).toEqual([spec.warn]);
  });

  it("dims everything while the link is lost",()=>{
    const spec=findThemePreset("phosphor")!;
    const html=renderToStaticMarkup(createElement(SignalPlanCydFace,{feeds:states,spec,landscape:false,offline:true}));
    for(const [,color] of html.matchAll(/fill="([^"]+)"/g)) expect([spec.panel,spec.dim]).toContain(color);
    expect(inkOf(html,"150%")).toEqual([spec.dim]);
  });

  it("draws at most eight feeds",()=>{
    const spec=findThemePreset("phosphor")!;
    const many=[...fixture,...fixture].map((f,i)=>({...f,id:`m${i}`}));
    const html=renderToStaticMarkup(createElement(SignalPlanCydFace,{feeds:many,spec,landscape:false,offline:false}));
    expect([...html.matchAll(new RegExp(`fill="${spec.panel}"`,"g"))].length).toBe(8);
  });
});
