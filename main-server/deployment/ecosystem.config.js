// PM2 ecosystem — alternative to systemd/Docker
// pm2 start deployment/ecosystem.config.js && pm2 save
module.exports = {
  apps: [
    {
      name: 'appnexa-payment-server',
      script: 'src/index.js',
      cwd: __dirname + '/..',
      instances: 1,           // the in-process queue/ledger expects a single worker; scale via multiple HOSTS + a shared limiter
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 20,
      restart_delay: 4000,
      max_memory_restart: '700M',
      env: { NODE_ENV: 'production', PORT: 8787, TRUST_PROXY: 1 },
      error_file: 'logs/pm2-error.log',
      out_file: 'logs/pm2-out.log',
      merge_logs: true,
      time: true,
    },
  ],
}
