import type { NextConfig } from "next";

const API = process.env.PRIVACYGYM_API ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // The browser calls /api/* on this site; Next forwards it to FastAPI. No CORS needed.
  rewrites() {
    return [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
  },
};

export default nextConfig;
