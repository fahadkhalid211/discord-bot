// pm2 process file for a Hostinger VPS (or any Linux server).
//   npm ci && npm run build
//   pm2 start ecosystem.config.js && pm2 save && pm2 startup
module.exports = {
  apps: [
    {
      name: "mentor-dashboard",
      script: "node_modules/next/dist/bin/next",
      args: "start",
      env: { NODE_ENV: "production", PORT: 3000 },
      max_memory_restart: "800M",
    },
    {
      name: "mentor-bot",
      script: "node_modules/tsx/dist/cli.mjs",
      args: "scripts/bot-gateway.ts",
      env: { NODE_ENV: "production" },
      restart_delay: 5000,
      max_memory_restart: "400M",
    },
  ],
};
