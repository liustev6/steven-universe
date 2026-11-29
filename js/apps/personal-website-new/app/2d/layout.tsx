import NavBar from "@/components/common/Navbar";
import ChatbotWrapper from "@/components/common/ChatbotWrapper";
import NeonTrail from "@/components/effects/NeonTrail";
import FooterWrapper from "@/components/common/FooterWrapper";

/**
 * The 2D website, under /2d: its chrome (neon trail, navbar, footer, chatbot) around every page.
 * The intro animation isn't here: it plays on the landing page (/) only, so a link straight to a
 * 2D page opens that page.
 */
export default function SiteLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <NeonTrail />
      <NavBar />
      {children}
      <FooterWrapper />
      <ChatbotWrapper />
    </>
  );
}
