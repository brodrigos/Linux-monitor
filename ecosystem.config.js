module.exports = {
  apps: [
    {
      name: 'linux-monitor',
      script: 'server.js',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '200M',
      // Rode com sudo para backup em /var/backups e montagem SMB funcionarem
      env: {
        PORT: 3032,
        HOST: '0.0.0.0',
        NODE_ENV: 'production'
      }
    }
  ]
};
