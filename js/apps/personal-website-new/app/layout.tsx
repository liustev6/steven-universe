import type { Metadata } from "next";
import AmbientMusic from "@/app/_shared/sound/AmbientMusic";
import MusicButton from "@/app/_shared/sound/MusicButton";
import { AppProviders } from "@/app/_shared/state/AppProviders";
import "./globals.css";

export const metadata: Metadata = {
  title: "Hongyuan (Steven) Liu | AI Developer",
  description: "Portfolio of Hongyuan (Steven) Liu, M.Eng. student at UPenn specializing in Machine Learning, Software Engineering, and UI/UX Design.",
  icons: {
    icon: "/favicon.png",
  },
  openGraph: {
    title: "Hongyuan (Steven) Liu | AI Developer",
    description: "Portfolio of Hongyuan (Steven) Liu, M.Eng. student at UPenn specializing in Machine Learning, Software Engineering, and UI/UX Design.",
    url: "https://www.liustev6.ca",
    siteName: "Hongyuan (Steven) Liu",
    images: [
      {
        url: "https://www.liustev6.ca/cover.png",
        width: 1200,
        height: 630,
        alt: "Hongyuan (Steven) Liu Portfolio",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Hongyuan (Steven) Liu | AI Developer",
    description: "Hongyuan (Steven) Liu's personal portfolio. I'm Steven, a Master's student at the University of Pennsylvania, specializing in Machine Learning, Software Engineering and UI/UX Design.",
    images: ["https://www.liustev6.ca/cover.png"],
  },
  other: {
    "google-site-verification": "your-verification-code", // Update if you have one
  },
};

/**
 * The root layout: the document. Each part of the site brings its own chrome:
 * - app/page.tsx  the landing page (/): STEV.LIU, then a choice of 2.5D or 3D
 * - app/2.5d/     the 2.5D site (the particle sphere), from /2.5d/home
 * - app/2d/       the 2D website (neon trail, navbar, footer, chatbot)
 * - app/3d/       the 3D website (the walkable lobby), full screen
 * Around them all, the site-wide state (state/AppProviders.tsx): background music and microphone access; and
 * over them, the background music and its button, which stay put (and keep playing) from page to
 * page (the 3D site shows the button among its own hints).
 */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        <AppProviders>
          {children}
          <MusicButton />
          <AmbientMusic />
        </AppProviders>
      </body>
    </html>
  );
}
