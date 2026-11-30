const express = require('express');
const path = require('path');
const fs = require('fs');
const router = express.Router();

class PluginManager {
  constructor(app) {
    this.app = app;
    this.plugins = new Map();
  }

  discoverAndRegister(modulesPath = __dirname) {
    const files = fs.readdirSync(modulesPath);
    for (const file of files) {
      if (file.endsWith('.js') && file !== 'plugin-manager.js') {
        try {
          const fullPath = path.join(modulesPath, file);
          const plugin = require(fullPath);
          if (typeof plugin.register === 'function') {
            const metadata = plugin.metadata || { name: file.replace('.js', ''), version: '1.0.0', description: file };
            this.plugins.set(metadata.name || file.replace('.js', ''), {
              ...metadata,
              module: plugin
            });
            plugin.register(this.app);
          }
        } catch (err) {
          console.error(`[PluginManager] Error loading ${file}: ${err.message}`);
        }
      }
    }
  }

  getPlugins() {
    const result = [];
    for (const [name, plugin] of this.plugins) {
      result.push({
        name: plugin.name,
        version: plugin.version,
        description: plugin.description || '',
        routes: plugin.routes || []
      });
    }
    return result;
  }

  getPlugin(name) {
    return this.plugins.get(name) || null;
  }

  registerPlugin(metadata) {
    this.plugins.set(metadata.name, {
      ...metadata,
      module: metadata.module || null
    });
  }
}

router.get('/api/plugins', (req, res) => {
  try {
    const plugins = req.app.plugins.getPlugins();
    res.json({ plugins, total: plugins.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/plugins/:name', (req, res) => {
  try {
    const plugin = req.app.plugins.getPlugin(req.params.name);
    if (!plugin) return res.status(404).json({ error: `Plugin '${req.params.name}' not found` });
    res.json({
      name: plugin.name,
      version: plugin.version,
      description: plugin.description || '',
      routes: plugin.routes || []
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/plugins/:name/routes', (req, res) => {
  try {
    const plugin = req.app.plugins.getPlugin(req.params.name);
    if (!plugin) return res.status(404).json({ error: `Plugin '${req.params.name}' not found` });
    res.json({
      name: req.params.name,
      routes: plugin.routes || []
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = {
  register(app) {
    app.plugins = new PluginManager(app);
    app.use(router);
  },
  router
};
