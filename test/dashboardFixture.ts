const PRIVATE_BASELINE_SHA = 'a16db823884ef4c8a6056214c624eaf12fc12a454e31a93f2ab180b5948cc887';

export const usesPublicDashboardFixture = import.meta.env.VITE_DASHBOARD_CI_FIXTURE === '1';

export async function loadDashboardFixture(baseUrl: string): Promise<Uint8Array> {
  const file = usesPublicDashboardFixture ? 'dashboard-ci.duckdb' : 'baseline.duckdb';
  const response = await fetch(new URL(`data/crud-lab/${file}`, baseUrl));
  if (!response.ok) throw new Error(`Failed to load ${file}: HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  if (!usesPublicDashboardFixture) {
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      byte => byte.toString(16).padStart(2, '0')).join('');
    if (hash !== PRIVATE_BASELINE_SHA) throw new Error('Private dashboard baseline hash mismatch');
  }
  return new Uint8Array(bytes);
}
