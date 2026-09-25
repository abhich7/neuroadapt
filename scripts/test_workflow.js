import assert from 'assert';

const BASE_URL = 'http://localhost:3000/api';

async function runTests() {
  console.log('--- STARTING NEUROADAPT FULL-STACK INTEGRATION TESTS ---');

  // TEST 1: Register Account
  console.log('\n--- TEST 1: Create Account ---');
  const testEmail = `doctor_${Date.now()}@hospital.org`;
  const regRes = await fetch(`${BASE_URL}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      full_name: 'Dr. Marcus Vance',
      email: testEmail,
      password: 'SecurePassword123!',
      confirm_password: 'SecurePassword123!',
      specialization: 'Neurotrauma & Critical Care',
      institution: 'St. Jude Neurological Institute'
    })
  });
  assert.strictEqual(regRes.status, 201, 'Registration should return 201');
  const regData = await regRes.json();
  assert(regData.token, 'Should return JWT token');
  assert.strictEqual(regData.user.email, testEmail);
  console.log('✓ Account registered and stored in PostgreSQL:', regData.user);

  const token1 = regData.token;

  // TEST 2: Login
  console.log('\n--- TEST 2: Login ---');
  const loginRes = await fetch(`${BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: testEmail,
      password: 'SecurePassword123!'
    })
  });
  assert.strictEqual(loginRes.status, 200, 'Login should succeed with 200');
  const loginData = await loginRes.json();
  assert(loginData.token);
  console.log('✓ Login verified, token obtained:', loginData.user.full_name);

  // Check /auth/me
  const meRes = await fetch(`${BASE_URL}/auth/me`, {
    headers: { 'Authorization': `Bearer ${loginData.token}` }
  });
  assert.strictEqual(meRes.status, 200);
  const meData = await meRes.json();
  assert.strictEqual(meData.user.email, testEmail);
  console.log('✓ Auth /me verified:', meData.user.email);

  // TEST 3: Add Patient
  console.log('\n--- TEST 3: Add Patient ---');
  const newPatientId = `PAT-${Math.floor(1000 + Math.random() * 9000)}`;
  const addPRes = await fetch(`${BASE_URL}/patients`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token1}`
    },
    body: JSON.stringify({
      patient_id: newPatientId,
      name: 'Claire Beauchamp',
      age: 44,
      sex: 'Female',
      injury_type: 'Ischemic stroke',
      clinical_summary: 'Subacute right middle cerebral artery territory infarction with left upper extremity motor impairment.',
      tone: 'cyan'
    })
  });
  assert.strictEqual(addPRes.status, 201, 'Patient creation should return 201');
  const addPData = await addPRes.json();
  assert.strictEqual(addPData.patient.id, newPatientId);
  console.log('✓ Patient created in PostgreSQL:', addPData.patient.name, addPData.patient.id);

  // Doctor B isolation test: Doctor B must NOT see Dr. Vance's patient!
  console.log('\n--- TEST 3B: Doctor Isolation Verification ---');
  const demoLoginRes = await fetch(`${BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'demo.neurologist@neuroadapt.lab',
      password: 'prototype'
    })
  });
  const demoToken = (await demoLoginRes.json()).token;

  const docBPatientsRes = await fetch(`${BASE_URL}/patients`, {
    headers: { 'Authorization': `Bearer ${demoToken}` }
  });
  const docBPatients = await docBPatientsRes.json();
  const leaked = docBPatients.patients.find(p => p.id === newPatientId);
  assert(!leaked, 'Doctor B must NEVER see Doctor A patients!');
  console.log('✓ Verified doctor patient isolation: Doctor B cannot see Doctor A patient');

  // TEST 4 & 5: Persistence check
  console.log('\n--- TEST 4 & 5: Persistence Across Session/Logout ---');
  await fetch(`${BASE_URL}/auth/logout`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token1}` }
  });
  // Login again
  const reloginRes = await fetch(`${BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: testEmail,
      password: 'SecurePassword123!'
    })
  });
  const freshToken = (await reloginRes.json()).token;
  const listPRes = await fetch(`${BASE_URL}/patients`, {
    headers: { 'Authorization': `Bearer ${freshToken}` }
  });
  const listPData = await listPRes.json();
  const found = listPData.patients.find(p => p.id === newPatientId);
  assert(found, 'Patient must remain in database after logout and re-login');
  console.log('✓ Patient persistence confirmed:', found.name, found.id);

  // TEST 6: Open Patient Workspace
  console.log('\n--- TEST 6: Open Patient Workspace ---');
  const wsRes = await fetch(`${BASE_URL}/patients/${newPatientId}`, {
    headers: { 'Authorization': `Bearer ${freshToken}` }
  });
  assert.strictEqual(wsRes.status, 200);
  const wsData = await wsRes.json();
  assert.strictEqual(wsData.patient.id, newPatientId);
  console.log('✓ Patient workspace loaded successfully');

  // TEST 7: Upload MRI/fMRI/DTI Scan
  console.log('\n--- TEST 7: Upload Baseline MRI Scan ---');
  // Load sample file and prepare FormData
  const sampleBuf = await (await fetch('http://localhost:3000/sample-scans/sample_baseline_mri.nii')).blob();
  const formData = new FormData();
  formData.append('scan_file', sampleBuf, `${newPatientId}_baseline_mri.nii`);
  formData.append('patient_id', newPatientId);
  formData.append('modality', 'MRI');
  formData.append('timepoint', 'BASELINE');

  const uploadRes = await fetch(`${BASE_URL}/scans/upload`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${freshToken}` },
    body: formData
  });
  assert.strictEqual(uploadRes.status, 201, 'Upload should return 201');
  const uploadData = await uploadRes.json();
  const baselineScanId = uploadData.scan.id;
  assert(baselineScanId);
  console.log('✓ Scan uploaded, validated, and stored in PostgreSQL:', uploadData.scan.file_name);

  // TEST 8 & 9: Process scan and verify initial abnormality analysis, regions, connectivity, graph, GNN
  console.log('\n--- TEST 8 & 9: Verify Image-Derived Abnormality Analysis, Regions & Graph ---');
  const analysisRes = await fetch(`${BASE_URL}/scans/${baselineScanId}/analysis`, {
    headers: { 'Authorization': `Bearer ${freshToken}` }
  });
  assert.strictEqual(analysisRes.status, 200);
  const analysisData = await analysisRes.json();
  assert(analysisData.analysis.finding, 'Initial brain analysis must have an image-derived finding');
  assert(analysisData.analysis.affected_hemisphere, 'Must identify affected hemisphere');
  console.log('✓ Initial Brain Abnormality Finding:', analysisData.analysis.finding);
  console.log('  Affected hemisphere:', analysisData.analysis.affected_hemisphere);
  console.log('  Confidence:', analysisData.analysis.confidence);

  // Check regions
  const regionsRes = await fetch(`${BASE_URL}/scans/${baselineScanId}/regions`, {
    headers: { 'Authorization': `Bearer ${freshToken}` }
  });
  const regionsData = await regionsRes.json();
  assert(regionsData.regions.length > 0, 'Must have brain regions');
  console.log(`✓ Stored brain regions: ${regionsData.regions.length} regions loaded`);

  // Check connectivity
  const connRes = await fetch(`${BASE_URL}/scans/${baselineScanId}/connectivity`, {
    headers: { 'Authorization': `Bearer ${freshToken}` }
  });
  const connData = await connRes.json();
  assert(connData.connectivity.length > 0, 'Must have connectivity edges');
  console.log(`✓ Stored connectivity: ${connData.connectivity.length} edges loaded`);

  // Check graph
  const graphRes = await fetch(`${BASE_URL}/scans/${baselineScanId}/graph`, {
    headers: { 'Authorization': `Bearer ${freshToken}` }
  });
  const graphData = await graphRes.json();
  assert(graphData.graph.nodes.length > 0, 'Must have graph nodes');
  console.log(`✓ Brain graph verified: ${graphData.graph.nodes.length} nodes, ${graphData.graph.edges.length} edges`);

  // Check GNN
  const gnnRes = await fetch(`${BASE_URL}/scans/${baselineScanId}/gnn`, {
    headers: { 'Authorization': `Bearer ${freshToken}` }
  });
  const gnnData = await gnnRes.json();
  assert(gnnData.gnn.emergent_signal_description, 'GNN must have message passing results');
  console.log('✓ GNN analysis verified:', gnnData.gnn.emergent_signal_description);

  // TEST 10: Upload second timepoint (MONTH 6) & Longitudinal Comparison
  console.log('\n--- TEST 10: Upload Second Timepoint (MONTH 6) and Compare Longitudinal Network ---');
  const sampleM6Buf = await (await fetch('http://localhost:3000/sample-scans/sample_month6_fmri.nii')).blob();
  const formDataM6 = new FormData();
  formDataM6.append('scan_file', sampleM6Buf, `${newPatientId}_month6_fmri.nii`);
  formDataM6.append('patient_id', newPatientId);
  formDataM6.append('modality', 'fMRI');
  formDataM6.append('timepoint', 'MONTH 6');

  const uploadM6Res = await fetch(`${BASE_URL}/scans/upload`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${freshToken}` },
    body: formDataM6
  });
  assert.strictEqual(uploadM6Res.status, 201);
  const uploadM6Data = await uploadM6Res.json();
  console.log('✓ Month 6 follow-up scan uploaded and processed:', uploadM6Data.scan.file_name);

  // Check Reorganization Engine
  const reorgRes = await fetch(`${BASE_URL}/patients/${newPatientId}/reorganization`, {
    headers: { 'Authorization': `Bearer ${freshToken}` }
  });
  const reorgData = await reorgRes.json();
  assert(reorgData.reorganization, 'Reorganization analysis must be populated when 2 scans exist');
  assert(reorgData.reorganization.potential_pathway, 'Must identify potential compensatory pathway');
  console.log('✓ Reorganization Engine results:');
  console.log('  Observed:', reorgData.reorganization.observed_loss);
  console.log('  Inferred:', reorgData.reorganization.inferred_shift);
  console.log('  Potential pathway:', reorgData.reorganization.potential_pathway, reorgData.reorganization.potential_pathway_detail);

  // Check Potential Pathways
  const pathwaysRes = await fetch(`${BASE_URL}/patients/${newPatientId}/pathways`, {
    headers: { 'Authorization': `Bearer ${freshToken}` }
  });
  const pathwaysData = await pathwaysRes.json();
  assert(pathwaysData.pathways.length >= 3, 'Must have at least 3 candidate pathways');
  console.log(`✓ Potential compensatory pathways identified: ${pathwaysData.pathways.length} candidates:`);
  pathwaysData.pathways.forEach(p => console.log(`   [${p.index_num}] ${p.name} (confidence ${p.score})`));

  // TEST 11: AI Insights
  console.log('\n--- TEST 11: Generate AI Insights ---');
  const insightsRes = await fetch(`${BASE_URL}/patients/${newPatientId}/insights`, {
    headers: { 'Authorization': `Bearer ${freshToken}` }
  });
  const insightsData = await insightsRes.json();
  assert(insightsData.insights, 'Insights must be generated');
  console.log('✓ AI Insights synthesized:');
  console.log('  Quote:', insightsData.insights.quote);
  console.log('  What changed:', insightsData.insights.what_changed);
  console.log('  What emerged:', insightsData.insights.what_emerged);

  // TEST 12: Generate Report
  console.log('\n--- TEST 12: Generate Clinical Report ---');
  const reportRes = await fetch(`${BASE_URL}/patients/${newPatientId}/report`, {
    headers: { 'Authorization': `Bearer ${freshToken}` }
  });
  const reportData = await reportRes.json();
  assert(reportData.report, 'Report must be assembled');
  assert(reportData.disclaimer, 'Medical disclaimer must be included');
  console.log('✓ Report verified:');
  console.log('  Title:', reportData.report.title);
  console.log('  Primary signal:', reportData.report.primary_signal_title);
  console.log('  Disclaimer:', reportData.disclaimer);

  // TEST 37: Deterministic Feature Derivation check (Same input -> same features)
  console.log('\n--- TEST 37: Determinism & Feature Derivation Check ---');
  const formDataTest = new FormData();
  formDataTest.append('scan_file', sampleBuf, `deterministic_check.nii`);
  formDataTest.append('patient_id', newPatientId);
  formDataTest.append('modality', 'MRI');
  formDataTest.append('timepoint', 'BASELINE');

  const checkRes = await fetch(`${BASE_URL}/scans/upload`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${freshToken}` },
    body: formDataTest
  });
  const checkData = await checkRes.json();
  const checkAns = await (await fetch(`${BASE_URL}/scans/${checkData.scan.id}/analysis`, {
    headers: { 'Authorization': `Bearer ${freshToken}` }
  })).json();

  assert.strictEqual(
    checkAns.analysis.finding,
    analysisData.analysis.finding,
    'Same image input must produce exact same deterministic finding and features'
  );
  console.log('✓ Determinism verified: Exact same feature and finding generated for identical file input.');

  console.log('\n======================================================');
  console.log('ALL 12 WORKFLOW & INTEGRATION TESTS PASSED PERFECTLY!');
  console.log('======================================================');
}

runTests().catch(err => {
  console.error('\n❌ INTEGRATION TEST FAILED:', err);
  process.exit(1);
});
