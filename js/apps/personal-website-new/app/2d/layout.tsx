import NavBar from "@/app/2d/_components/common/Navbar";
import ChatbotWrapper from "@/app/2d/_components/common/ChatbotWrapper";
import NeonTrail from "@/app/2d/_components/effects/NeonTrail";
import FooterWrapper from "@/app/2d/_components/common/FooterWrapper";
import "./2d.global.css";

/**
 * The 2D website, under /2d: its chrome (neon trail, navbar, footer, chatbot) around every page.
 * The intro animation isn't here: it plays on the landing page (/) only, so a link straight to a
 * 2D page opens that page. Its styles (2d.global.css) apply inside .site-2d, a wrapper that
 * adds no box of its own (display: contents).
 */
export default function SiteLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="site-2d contents">
      <NeonTrail />
      <NavBar />
      {children}
      <FooterWrapper />
      <ChatbotWrapper />
    </div>
  );
}
