import { PageHeader, Skeleton } from "@/components/ui";
import { AutomationsContent } from "@/features/automations/automations-content";
import type { Metadata } from "next";
import { Suspense } from "react";

export const metadata: Metadata = { title: "Automations" };

export default function AutomationsPage() {
  return (
    <div className="w-full max-w-[880px] lg:mx-0 mx-auto">
      <PageHeader
        keepDescriptionOnPhone
        title="Automations"
        description="Automations send by themselves until you turn them off. Email templates are filled from your calendar when you ask in chat, and always wait for Send."
      />
      <Suspense fallback={<Skeleton className="h-72 rounded-2xl" />}>
        <AutomationsContent />
      </Suspense>
    </div>
  );
}
