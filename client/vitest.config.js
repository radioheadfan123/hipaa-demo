import { defineConfig } from 'vitest/config';

// Pin a US time zone so date bugs that only show west of Greenwich fail here too.
process.env.TZ = 'America/Chicago';

export default defineConfig({ test: { environment: 'node' } });
