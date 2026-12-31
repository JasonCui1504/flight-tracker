import type { Metadata } from "next";
import { Suspense } from "react";
import History from "./History";

export const metadata: Metadata = {
  title: "Past performance · Flights",
  description: "How often flights on a US route arrived on time over the past year, and how often you'd have made your connection.",
};

export default function Page() {
  return (
    <Suspense>
      <History />
    </Suspense>
  );
}
