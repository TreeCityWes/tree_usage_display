# UI kit

See everything at `/ui-kit` in development (`?theme=meridian-bone` opens a palette). Import from `@/components/ui`.

## Page

```tsx
import { AppShell } from "@/components/site-nav";
<AppShell active="insights" title={payload?.hdr} wire={payload?.th} heading="Insights" intro="One sentence."
  status={<ConnectionStatus state="live" detail="Checked 1 min ago" />} actions={<Button>Export</Button>}>
```

AppShell renders the h1, `<main>`, header, phone tab bar and palette. Leave out `title` and `wire` where the page has no payload: the last ones seen are kept. Nothing else needs a background or font set.

## Colour

Roles are Tailwind colours: `bg panel line dim text glow(ok) accent warn crit`. Extra surfaces: `well` (recessed), `raised` (floating), `hover`, `press`, `soft-ok|warn|crit|accent` (tints), `edge` (control borders), `focus`, `primary`/`on-primary`.

- `bg-crit`, `border-crit`, `fill-crit` are the exact role. `text-crit` is the same role made readable (4.5:1) on every surface. In CSS: `var(--ui-crit)` and `var(--ui-ink-crit)`.
- Feed colours: `const { ink } = useUiTheme()` from `@/components/display-theme`, then `ink(feed.color, 3)` for marks, `ink(feed.color)` for text.
- Preview a palette in part of a page: `<DisplayThemeProvider theme={spec} className="bg-bg p-4">`.
- Never write a hex value, and never show a level by colour alone.

## Type

Body is the default font. `font-heading` for headings. `t-num` for any number that changes. `t-label` for instrument labels of one to three words. Body `text-sm` or larger, notes `text-[0.8125rem]`, never below `text-2xs` (11px).

## Primitives

```tsx
<Button variant="primary" icon="check" busy={saving}>Save</Button>        // primary secondary quiet danger; sm md lg; block
<ButtonLink href="/config" iconEnd="chevron-right">Settings</ButtonLink>  // anything that navigates
<IconButton icon="trash" label="Remove Claude" variant="danger" />        // label is required
<CopyButton value={url} label="Copy address" iconOnly />                  // works on plain http

<Input label="Title" hint="Up to 14 characters." error={err} value={v} onValueChange={setV} mono suffix="%" />
<PasswordInput label="Password" autoComplete="current-password" value={v} onValueChange={setV} />
<Select label="Refresh" info="Explains the term." options={[{ value: "8", label: "8 seconds" }]} value={v} onValueChange={setV} />
<ColorInput label="Glow" value={hex} onValueChange={setHex} />            // only ever gives you #rrggbb
<Slider label="Warn at" value={n} min={1} max={99} onValueChange={setN} format={(v) => `${v}%`} />
<Switch label="Show API feeds" hint="Off hides them." checked={on} onCheckedChange={setOn} />
<Segmented label="Orientation" options={[{ value: "p", label: "Portrait", icon: "phone" }]} value={v} onValueChange={setV} />
<Field label="Custom" hint="...">{(control) => <textarea {...control} />}</Field>

<Card pad="md"><CardHeader title="Feeds" description="..." icon="gauge" actions={<Button size="sm">Add</Button>} /></Card>
<StatusPill state="warn">2 high</StatusPill>                              // ok warn crit stale off; StatusIcon for the shape alone
<Badge tone="accent" icon="key">Uses a key</Badge>
<Meter label="Claude, weekly" value={62} warnAt={70} critAt={90} marker={40} muted={stale} size="lg" />
<Sparkline values={[1, 4, null, 9]} max={100} color={ink(feed.color, 3)} label="Up to 9%" />
<AreaChart label="Claude, percent used" points={[{ t: ms, v: 12 }]} forecast={next} max={100}
  formatValue={(v) => `${v}%`} thresholds={[{ value: 70, label: "Warn", tone: "warn" }]} />

<Dialog open={open} onClose={close} title="Remove feed?" description="This cannot be undone."
  footer={<><Button onClick={close}>Keep it</Button><Button variant="danger">Remove</Button></>} />   // data-autofocus picks the first focus
<Popover label="Filter" trigger={<Button>Filter</Button>}>{(close) => <Button onClick={close}>Done</Button>}</Popover>
<InfoTip term="burn rate">How fast you are using the limit.</InfoTip>     // or label="About burn rate" for an info icon
<Tooltip content="Moves it up one place"><IconButton icon="chevron-up" label="Move up" /></Tooltip>
const { toast } = useToast(); toast({ title: "Saved", tone: "ok" });      // crit, or one with an action, stays until dismissed

<EmptyState icon="chart" title="No readings yet" action={<Button>Check now</Button>}>Why, and what to do.</EmptyState>
<Skeleton className="h-6 w-1/3" />
<Tabs label="Range" value={tab} onValueChange={setTab} items={[{ id: "day", label: "Day", content: <Day /> }]} />
<Disclosure title="Technical details" meta="3" name="faq">...</Disclosure>   // same name: one open at a time
<Icon name="bell" />  <Icon name={providerIcon(feed.source)} />           // names: ICON_NAMES
```

Helpers: `buttonClass`, `copyText`, `meterLevel`; `hit-40` grows a small control's touch area to 40px (it sets `position: relative`).
