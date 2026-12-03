/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    instrumentationHook: true, // runs src/instrumentation.ts once at server start
    serverComponentsExternalPackages: ["pdf-parse", "mammoth", "jszip", "@libsql/client", "groq-sdk", "ffmpeg-static"],
  },
};

export default nextConfig;
