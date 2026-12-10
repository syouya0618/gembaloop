import type { Metadata, Viewport } from "next";
import { getPreferences } from "@/server/page-context.ts";
import { ServiceWorkerRegistration } from "./sw-register.tsx";
import "./globals.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Inventory Hub",
  description: "Open-source stock-take (physical inventory count) app for small teams.",
  applicationName: "Inventory Hub",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/icons/icon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
  appleWebApp: { capable: true, title: "Inventory Hub", statusBarStyle: "default" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0b1018" },
    { media: "(prefers-color-scheme: light)", color: "#f1f5f8" },
  ],
};

/**
 * The theme and language are read from cookies on the server and written into <html>, so the
 * very first paint already has the right colours (no flash) without any inline script.
 * "system" is resolved by CSS (prefers-color-scheme).
 */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { locale, theme } = await getPreferences();
  return (
    <html lang={locale} data-theme={theme} suppressHydrationWarning>
      <body>
        {children}
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
}
