"use client";

import { Badge, Card, CardHeader, Disclosure, Icon, providerIcon } from "@/components/ui";
import { JUMP, Section, TextLink } from "./parts";
import { PROVIDER_ROWS } from "./providers";

export const providerId = (source: string) => `from-${source}`;

/** The names at a glance; what each one reads and needs is folded away. */
function List({ access }: { access: "published" | "unofficial" }) {
  const rows = PROVIDER_ROWS.filter((p) => p.access === access);
  return (
    <>
      <ul className="mb-4 flex flex-wrap gap-x-4 gap-y-2 text-sm text-text">
        {rows.map(({ source, name }) => (
          <li key={source} className="flex items-center gap-1.5">
            <Icon name={providerIcon(source)} size={16} className="text-dim" />
            {name}
          </li>
        ))}
      </ul>
      <Disclosure title="What each one shows and needs" meta={rows.length} className="bg-well">
        <ul className="flex flex-col">
          {rows.map(({ source, name, shows, needs, untested }) => (
            <li key={source} id={providerId(source)} tabIndex={-1} className={`grid grid-cols-[1.25rem_minmax(0,1fr)] gap-3 border-t border-line py-3 first:border-t-0 first:pt-0 last:pb-0 ${JUMP}`}>
              <Icon name={providerIcon(source)} size={20} className="mt-0.5 text-dim" />
              <div className="min-w-0 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-semibold text-text">
                  {name}
                  {untested && <Badge>Not tried yet</Badge>}
                </p>
                <p className="mt-0.5 text-text">{shows}</p>
                <p className="mt-0.5 text-dim">Needs: {needs}</p>
              </div>
            </li>
          ))}
        </ul>
      </Disclosure>
    </>
  );
}

export function Sources() {
  return (
    <Section
      id="sources"
      title="Where the numbers come from"
      intro="Every number is the provider’s own. This app does not count your messages or tokens. What differs is whether the provider promises to keep that way of reading it."
    >
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            level={3}
            icon="visor"
            title="Unofficial"
            description="The source is not documented for others to use. It can change or stop without notice. Most plan limits can only be read this way."
          />
          <List access="unofficial" />
        </Card>
        <Card>
          <CardHeader
            level={3}
            icon="page"
            title="Published"
            description="The provider documents it, so it should keep working. These are mostly the accounts you pay by use."
          />
          <List access="published" />
        </Card>
      </div>
      <p className="max-w-prose text-sm text-dim">
        “Not tried yet” means it was built from the provider’s documentation and never checked with a real account. Compare the first reading with the provider’s own page.
        All credentials are added in <TextLink href="/config#feeds">Settings, Feeds</TextLink>. They stay on this server and are sent only to their own provider.
      </p>
    </Section>
  );
}
