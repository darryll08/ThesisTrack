import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["172.30.208.1"],
  // Admin digabung ke koordinator; link lama /admin/... diarahkan ke halaman koordinator yang sama.
  async redirects() {
    return [
      { source: "/admin", destination: "/koordinator", permanent: false },
      { source: "/admin/:path*", destination: "/koordinator/:path*", permanent: false },
    ];
  },
};

export default nextConfig;
