import assert from 'assert';

const BASE_URL = 'http://localhost:3000/api';

async function testPersistence() {
  console.log('\n--- TESTING DATABASE PERSISTENCE ACROSS RESTART ---');

  // Login with demo neurologist
  const loginRes = await fetch(`${BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'demo.neurologist@neuroadapt.lab',
      password: 'prototype'
    })
  });
  assert.strictEqual(loginRes.status, 200, 'Login must succeed');
  const { token, user } = await loginRes.json();
  console.log('✓ Successfully logged in as:', user.full_name);

  // Verify default and created patients persist
  const patientsRes = await fetch(`${BASE_URL}/patients`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });
  const { patients } = await patientsRes.json();
  assert(patients.length >= 3, 'All seeded patients must persist');
  console.log(`✓ Patients persisted in PostgreSQL: ${patients.length} patient records found:`);
  patients.forEach(p => console.log(`   - ${p.id}: ${p.name} (${p.injury_type}, ${p.current_timepoint})`));

  // Verify PAT-0248 workspace
  const wsRes = await fetch(`${BASE_URL}/patients/PAT-0248`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });
  const ws = await wsRes.json();
  assert(ws.patient, 'Patient PAT-0248 must exist');
  assert(ws.scans.length >= 2, 'PAT-0248 must have scans');
  assert(ws.analysis, 'PAT-0248 must have analysis');
  assert(ws.graph, 'PAT-0248 must have brain graph');
  assert(ws.regions.length >= 5, 'PAT-0248 must have brain regions');
  assert(ws.connectivity.length >= 5, 'PAT-0248 must have connectivity');
  assert(ws.reorganization, 'PAT-0248 must have reorganization analysis');
  assert(ws.pathways.length >= 3, 'PAT-0248 must have potential pathways');
  assert(ws.insights, 'PAT-0248 must have insights');

  console.log('✓ Verified full workspace data persisted for PAT-0248:');
  console.log(`   - Scans count: ${ws.scans.length}`);
  console.log(`   - Regions count: ${ws.regions.length}`);
  console.log(`   - Connectivity edges: ${ws.connectivity.length}`);
  console.log(`   - Graph nodes: ${ws.graph.nodes.length}`);
  console.log(`   - Reorganization observed: "${ws.reorganization.observed_loss}"`);
  console.log(`   - Potential pathway: "${ws.reorganization.potential_pathway}" (${ws.reorganization.potential_pathway_detail})`);
  console.log(`   - Pathways count: ${ws.pathways.length}`);
  console.log(`   - Insights quote: "${ws.insights.quote}"`);

  // Verify report persistence
  const repRes = await fetch(`${BASE_URL}/patients/PAT-0248/report`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });
  const rep = await repRes.json();
  assert(rep.report, 'Report must persist in database');
  console.log(`✓ Report persisted: "${rep.report.title}" - ${rep.report.subtitle}`);
  console.log(`   Disclaimer: "${rep.disclaimer}"`);

  console.log('\n======================================================');
  console.log('DATABASE PERSISTENCE VERIFICATION PASSED COMPLETELY!');
  console.log('======================================================');
}

testPersistence().catch(err => {
  console.error('\n❌ PERSISTENCE TEST FAILED:', err);
  process.exit(1);
});
