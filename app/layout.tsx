import type { Metadata, Viewport } from "next";
import "@fontsource-variable/geist";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://flights.jascui.com"),
  title: "Flights",
  description: "Type a flight number to see its times, delays, gates and where the plane is.",
  appleWebApp: { capable: true, title: "Flights", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = { themeColor: "#0d1110", viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
