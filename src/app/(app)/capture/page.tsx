import { PageHeader, Skeleton } from "@/components/ui";
import { CaptureView } from "@/features/capture/capture-view";
import type { Metadata } from "next";
import { Suspense } from "react";

export const metadata: Metadata = { title: "Snap to plan" };

/**
 * Snap to plan: a photo, PDF, or anything shared from another app becomes
 * plans. Reached from the app icon's long-press menu, Android's share menu,
 * and Home. Nothing is saved until the assistant's cards are approved.
 */
export default function CapturePage() {
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Snap to plan"
        description="A syllabus, flyer, whiteboard or message. Whitespace pulls out the plans."
      />
      <Suspense fallback={<Skeleton className="h-72 rounded-2xl" />}>
        <CaptureView />
      </Suspense>
    </div>
  );
}
