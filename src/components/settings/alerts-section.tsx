"use client";

import { BrowserCard } from "@/components/alerts/browser-card";
import { DestinationsCard } from "@/components/alerts/destinations-card";
import { EventsCard } from "@/components/alerts/events-card";
import { MessagePreview } from "@/components/alerts/message-preview";
import { RecentAlerts } from "@/components/alerts/recent-alerts";
import { useAlerts } from "@/components/alerts/use-alerts";

/** Where alerts go, which events send one, what became of the last ones, and what they look like. */
export function AlertsSection() {
  const api = useAlerts();
  return (
    <div className="flex flex-col gap-4 font-sans">
      <DestinationsCard api={api} />
      <EventsCard />
      <RecentAlerts data={api.data} />
      <MessagePreview service={api.data?.destinations.find((d) => !d.problem)?.service} />
      <BrowserCard />
    </div>
  );
}
