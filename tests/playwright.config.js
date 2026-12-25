const path = require("path");
const { defineConfig } = require("playwright/test");

const PORT = 8765;

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: "*.spec.js",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0, // a check that only passes sometimes should be seen, not hidden
  reporter: "list",
  timeout: 60000,
  use: {
    actionTimeout: 10000,
    baseURL: `http://localhost:${PORT}`,
    browserName: "chromium",
    serviceWorkers: "block", // otherwise the offline cache would answer instead of the mocks
    locale: "en-US",
    timezoneId: "UTC",
    viewport: { width: 1280, height: 900 },
  },
  webServer: {
    command: `python3 -m http.server ${PORT}`,
    cwd: path.dirname(__dirname),
    url: `http://localhost:${PORT}/index.html`,
    reuseExistingServer: !process.env.CI,
    stdout: "ignore",
    stderr: "ignore",
  },
});
