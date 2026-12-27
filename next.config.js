/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // CRM root par hai: crm.rohtakhospital.shop (basePath /crm hataya 27 Dec 2026)
  async redirects() {
    return [
      { source: "/crm", destination: "/", permanent: false },
      { source: "/crm/:path*", destination: "/:path*", permanent: false },
    ];
  },
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
  experimental: { serverComponentsExternalPackages: ["exceljs", "bcryptjs"] },
};
module.exports = nextConfig;
