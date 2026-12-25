"use client";

import { ButtonLink, Card, CardHeader } from "@/components/ui";
import { Code, Facts, Name, Section, Step, Steps } from "./parts";

export function Antigravity() {
  return (
    <Section
      id="antigravity"
      title="Antigravity on another computer"
      intro="Antigravity’s limits can only be read where Google’s agy command is signed in. If that is not this server, a small program there, the reporter, sends them here."
    >
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <Steps>
            <Step title="Check that computer">
              <p>It needs Node.js 20 or newer, and agy signed in. This should print a version number of 20 or more:</p>
              <Code>node --version</Code>
            </Step>
            <Step title="Add it here">
              <p>In Settings, Feeds, find “Where Antigravity is read” and choose Add a computer. Give it a name, and check that the server address opens from that computer.</p>
              <div><ButtonLink size="sm" href="/config#feeds">Open feed settings</ButtonLink></div>
            </Step>
            <Step title="Run the first command there">
              <p>Settings shows it once, because it contains that computer’s own token. It downloads the reporter from this server and sends a first reading. Settings says when it has arrived.</p>
            </Step>
            <Step title="Keep it running">
              <p>The second command prints a schedule for every five minutes and changes nothing itself. Copy what it prints and run that.</p>
            </Step>
          </Steps>
        </Card>
        <Card>
          <CardHeader level={3} title="Good to know" />
          <Facts
            items={[
              "The token can send Antigravity readings and nothing else. Revoke it in Settings at any time.",
              "If this server has agy too, the newest reading is shown.",
              <>The reporter only runs agy’s own usage command, which costs nothing. If a run ever looks different, it stops asking, so at most one message is spent.</>,
              <>To start again after such a stop, run <Name>reporter.mjs</Name> once with <Name>--resume</Name>. If this server was the one that stopped, choose Try again in Settings.</>,
              "Over plain http, the token crosses your network unencrypted. Use it only at home or over a private network.",
            ]}
          />
        </Card>
      </div>
    </Section>
  );
}
