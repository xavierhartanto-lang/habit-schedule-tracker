import { PageHeader, Skeleton } from "@/components/ui";
import { InsightsContent } from "@/features/insights/insights-content";
import type { Metadata } from "next";
import { Suspense } from "react";

export const metadata: Metadata = { title: "Insights" };

export default function InsightsPage(props: PageProps<"/insights">) {
  return (
    <div className="space-y-6">
      <PageHeader title="Insights" description="What you got done this week." />
      <Suspense
        fallback={
          <div className="space-y-5">
            <Skeleton className="h-80 rounded-[28px]" />
            <div className="grid gap-5 lg:grid-cols-5">
              <Skeleton className="h-48 rounded-[20px] lg:col-span-2" />
              <Skeleton className="h-64 rounded-[20px] lg:col-span-3" />
            </div>
          </div>
        }
      >
        <InsightsContent searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
