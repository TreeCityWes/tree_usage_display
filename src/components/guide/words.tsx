"use client";

import { useState, type ReactNode } from "react";
import { FeedName } from "@/components/insights/outlook";
import { Card, Disclosure, Meter, StatusPill } from "@/components/ui";
import { GLOSSARY, type GlossaryKey } from "@/lib/glossary";
import { feedOutlook, limitName } from "@/lib/insights";
import { FEED_COLORS } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { exampleReading } from "./example";
import { JUMP, Section } from "./parts";

export const wordId = (key: GlossaryKey) => `word-${key}`;

function State({ word, pill, muted, value, amount, line, children }: {
  word: GlossaryKey;
  pill: ReactNode;
  muted?: boolean;
  value: number;
  amount: string;
  line: string;
  children: ReactNode;
}) {
  return (
    <Card as="article" className="flex flex-col gap-3">
      <div className={cn("flex flex-col gap-2 rounded-sm border border-line bg-well p-3", word === "ghost" && "opacity-65")}>
        <div className="flex items-center justify-between gap-2">
          <FeedName color={FEED_COLORS.claude} className="text-sm font-medium">Example plan</FeedName>
          {pill}
        </div>
        <p className="flex items-baseline justify-between gap-2 text-xs text-dim">
          {line}
          <span className={cn("t-num text-lg leading-none", muted ? "text-dim" : "text-text")}>{amount}</span>
        </p>
        <Meter label={`Example, ${GLOSSARY[word].term.toLowerCase()}`} value={value} valueText={amount} muted={muted} />
      </div>
      <div>
        <h3 className="font-heading text-lg font-semibold text-text">{GLOSSARY[word].term}</h3>
        <p className="mt-1 text-sm text-pretty text-text">{GLOSSARY[word].text}</p>
        <p className="mt-1.5 text-sm text-pretty text-dim">{children}</p>
      </div>
    </Card>
  );
}

export function Words() {
  const [now] = useState(() => Date.now());
  const idle = exampleReading([{ code: "5H", used: 0, gone: 0, idle: true }], now).feed;
  return (
    <Section id="words" title="Stale, idle, dimmed and balance" intro="Four words for a feed that is not simply counting up. Dim always means: do not read this as your usage right now.">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <State word="stale" pill={<StatusPill state="stale">Stale</StatusPill>} muted value={62} amount="62%" line={limitName("W")}>
          The dashboard and Settings say why, and what to do. The server keeps trying by itself.
        </State>
        <State word="idle" pill={<StatusPill state="off">Idle</StatusPill>} muted value={0} amount="—" line={limitName("5H")}>
          The app says: “{feedOutlook(idle, now).sentence}”
        </State>
        <State word="ghost" pill={<StatusPill state="off">Dimmed</StatusPill>} muted value={35} amount="35%" line={limitName("W")}>
          Switch on “Show it dimmed” in the feed’s settings. Good for a plan you keep but rarely use. To hide a feed completely, switch it off instead.
        </State>
        <State word="balance" pill={<StatusPill state="ok">Balance</StatusPill>} value={40} amount="$30 left" line="40% of a $50 budget used">
          The bar compares it with a budget you set. $30 left of a $50 budget reads as 40% used.
        </State>
      </div>
      <Disclosure id="glossary" className={JUMP} title="Every word, explained once" meta={Object.keys(GLOSSARY).length}>
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {(Object.entries(GLOSSARY) as [GlossaryKey, (typeof GLOSSARY)[GlossaryKey]][]).map(([key, { term, text }]) => (
            <div key={key} id={wordId(key)} tabIndex={-1} className={cn("rounded-sm", JUMP)}>
              <dt className="font-semibold text-text">{term}</dt>
              <dd className="mt-0.5 text-dim">{text}</dd>
            </div>
          ))}
        </dl>
      </Disclosure>
    </Section>
  );
}
