'use client';

import { usePathname } from 'next/navigation';
import Chatbot from './Chatbot';

/**
 * Wrapper component that conditionally renders Chatbot
 * based on current route
 *
 * Chatbot is hidden on:
 * - /2d/server page (3D interactive experience)
 * - /2d/stevenAi page (full Steven AI chat interface)
 */
export default function ChatbotWrapper() {
    const pathname = usePathname();

    // Hide chatbot on specific pages
    const shouldHideChatbot = pathname.startsWith('/2d/server') || pathname.startsWith('/2d/stevenAi');

    if (shouldHideChatbot) {
        return null;
    }

    return <Chatbot />;
}
