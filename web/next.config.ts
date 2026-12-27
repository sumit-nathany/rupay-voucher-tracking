import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      {
        source: '/wallet',
        destination: '/coupons',
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
