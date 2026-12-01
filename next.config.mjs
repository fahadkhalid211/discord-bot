/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    serverComponentsExternalPackages: ["pdf-parse", "mammoth", "jszip", "@libsql/client", "groq-sdk", "ffmpeg-static"],
  },
};

export default nextConfig;
