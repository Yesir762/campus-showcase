const origin = process.env.SITE_URL?.replace(/\/$/, "") ?? "http://127.0.0.1:3100";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw new Error("Use the loopback application address");
const token = process.env.ADMIN_SETUP_TOKEN;
if (!token) throw new Error("ADMIN_SETUP_TOKEN is required");

const response = await fetch(`${origin}/api/admin/bootstrap`, {
  method: "POST",
  headers: { Origin: origin, "X-Admin-Request": "1", "Content-Type": "application/json" },
  body: JSON.stringify({ token }),
  signal: AbortSignal.timeout(30000),
});
if (!response.ok) throw new Error(`Campus bootstrap failed: HTTP ${response.status} ${await response.text()}`);
