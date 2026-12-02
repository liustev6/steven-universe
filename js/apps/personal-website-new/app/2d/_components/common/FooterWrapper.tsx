'use client';

import { usePathname } from 'next/navigation';
import Footer from './Footer';

/**
 * Wrapper component that conditionally renders Chatbot
 * based on current route
 *
 * Chatbot is hidden on:
 * - /2d/server page (3D interactive experience)
 * - /2d/stevenAi page (full Steven AI chat interface)
 */
export default function FooterWrapper() {
    const pathname = usePathname();

    // Hide chatbot on specific pages
    const shouldHideFooter = pathname.startsWith('/2d/server');

    if (shouldHideFooter) {
        return null;
    }

    return <Footer />;
}
