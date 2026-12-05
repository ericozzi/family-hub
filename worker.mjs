const intervalMs = 5 * 60 * 1000;

async function run() {
  try {
    const response = await fetch("http://app:3000/api/google/maintenance", {
      method: "POST",
      headers: { "x-cron-secret": process.env.CRON_SECRET ?? "" }
    });
    if (!response.ok) {
      console.error(`Google sync maintenance failed with HTTP ${response.status}: ${await response.text()}`);
    } else {
      console.log(`Google sync maintenance: ${await response.text()}`);
    }
  } catch (error) {
    console.error("Google sync maintenance request failed", error);
  }
}

await run();
setInterval(run, intervalMs);
