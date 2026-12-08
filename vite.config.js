const path = require("node:path");

module.exports = {
  publicDir: false,
  build: {
    rollupOptions: {
      input: {
        home: path.resolve(__dirname, "index.html"),
        demo: path.resolve(__dirname, "demo/index.html")
      }
    }
  }
};
