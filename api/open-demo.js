function demoUrl() {
  const value = process.env.RENDER_DEMO_URL?.trim();
  if (!value?.startsWith("https://")) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return new URL("/demo/", url.origin).href;
  } catch {
    return null;
  }
}

module.exports = function openDemo(request, response) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Type", "text/plain; charset=utf-8");

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.statusCode = 405;
    response.setHeader("Allow", "GET, HEAD");
    return response.end("Method not allowed.");
  }

  const location = demoUrl();
  if (!location) {
    response.statusCode = 503;
    return response.end(request.method === "HEAD" ? undefined : "The live demo is not configured yet.");
  }

  response.statusCode = 302;
  response.setHeader("Location", location);
  return response.end();
};
