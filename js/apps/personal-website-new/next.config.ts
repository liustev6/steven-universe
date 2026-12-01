import type { NextConfig } from "next";
import os from "os";
import path from "path";

/**
 * This machine's addresses on the local network (e.g. 10.0.0.253), read each time the dev
 * server starts, so a phone on the same Wi-Fi can open http://<address>:3000. Next blocks dev
 * resources (live reload) for any other host. Development only; production ignores it.
 */
const lanAddresses = Object.values(os.networkInterfaces())
  .flat()
  .filter((a) => a !== undefined && a.family === "IPv4" && !a.internal)
  .map((a) => a!.address);

/** The 2D site's pages, which used to live at the root before the site split into /2d and /3d. */
const MOVED_TO_2D = ["project", "resume", "server", "campusEats", "stevenAi", "landSink", "foodImageClassify"];

const nextConfig: NextConfig = {
  // Repository root (not js/): Vercel's Git builds resolve the app path
  // relative to this, so it must be the repo root for Root Directory = js.
  outputFileTracingRoot: path.join(__dirname, "..", "..", ".."),
  allowedDevOrigins: lanAddresses,
  // Next's dev-only badge sits bottom right, so it doesn't cover the sound button (bottom left).
  devIndicators: { position: "bottom-right" },
  /**
   * Old addresses keep working (they're on résumés, profiles and in search results): each moved
   * page answers 308 Permanent Redirect to its new one. Exact paths only, so files in public/
   * with the same first segment (/project/*.jpg, /server/*.mp4, /resume/resume.pdf) still load.
   */
  async redirects() {
    return [
      ...MOVED_TO_2D.map((page) => ({ source: `/${page}`, destination: `/2d/${page}`, permanent: true })),
      // The 3D site used to live under /prototype, and later the new landing page was tried out there.
      { source: "/prototype", destination: "/", permanent: true },
      { source: "/prototype/home", destination: "/3d/home", permanent: true },
    ];
  },
};

export default nextConfig;
