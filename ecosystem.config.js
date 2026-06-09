// PM2 config — HR Events Watcher.
// Run-once scraper: executes, exits, and is re-launched by PM2 on the cron
// schedule below (Mondays 04:27 UTC, matching the original GitHub Actions cron).
// Server timezone is assumed UTC (set by deploy/server-bootstrap.sh).
module.exports = {
  apps: [
    {
      name: "hr-events-watcher",
      cwd: __dirname,
      script: "scraper.js",
      interpreter: "node",
      autorestart: false, // run-once job; do not restart on exit
      cron_restart: "27 4 * * 1",
      time: true,
      max_memory_restart: "512M",
      env: { NODE_ENV: "production", TZ: "UTC" },
    },
  ],
};
