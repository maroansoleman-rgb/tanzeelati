/** The browser only talks to this origin; /api is proxied to the API server so cookies stay same-origin. */
const API_URL = process.env.TESTPILOT_API_URL ?? "http://127.0.0.1:4000";
export default {
  poweredByHeader: false,
  async rewrites() { return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }]; },
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "no-referrer" },
    ] }];
  },
};
