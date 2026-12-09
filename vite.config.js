const path = require("node:path");

module.exports = ({ mode }) => ({
  publicDir: false,
  build: {
    rollupOptions: {
      input: {
        home: path.resolve(__dirname, "index.html"),
        ...(mode !== "vercel" && { demo: path.resolve(__dirname, "demo/index.html") })
      }
    }
  }
});
