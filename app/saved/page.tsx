import type { Metadata } from "next";
import SavedFlights from "./SavedFlights";

export const metadata: Metadata = { title: "My flights · Flights", description: "Your upcoming flights." };

export default function Page() {
  return <SavedFlights />;
}
